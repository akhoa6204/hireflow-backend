import { AppStatus, User, JobStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { randomUUID } from "crypto";
import { parse, id, text, requireThat, page } from "../common/core";
import { Injectable } from "@nestjs/common";
import { JobsRepository } from "../repo/jobs.repository";

const dataSchema = z.object({
  title: text.max(180),
  department: text.max(120),
  description: text,
  skills: z.array(z.string().max(100)).max(100),
  level: text.max(100),
  headcount: z.number().int().positive(),
  deadline: z
    .string()
    .datetime()
    .optional()
    .transform((x) => (x ? new Date(x) : undefined)),
});
export const jobTransitions: Record<JobStatus, JobStatus[]> = {
  DRAFT: ["OPEN"],
  OPEN: ["ON_HOLD", "CLOSED"],
  ON_HOLD: ["OPEN", "CLOSED"],
  CLOSED: ["OPEN"],
};

const NO_GROUP = "00000000-0000-0000-0000-000000000000";
const DAY = 24 * 60 * 60 * 1000;
const DEADLINE_SOON_DAYS = 30;
const ACTIVE_STATUSES: AppStatus[] = ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"];

const listFilters = z.object({
  status: z.nativeEnum(JobStatus).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  groupId: id.optional(),
  ownerId: id.optional(),
  assigned: z.enum(["true", "false"]).optional(),
  mine: z.enum(["true", "false"]).optional(),
  deadline: z.enum(["soon", "overdue", "none"]).optional(),
  includeTotal: z.enum(["true", "false"]).optional(),
  includeStats: z.enum(["true", "false"]).optional(),
});

/** Jobs a user may see: all for admins, otherwise their group's jobs and their own unallocated drafts. */
function jobScope(u: User): Prisma.JobWhereInput {
  if (u.role === "ADMIN") return {};
  return {
    OR: [
      { ownerId: u.id, groups: { none: { active: true } } },
      { groups: { some: { groupId: u.groupId || NO_GROUP, active: true } } },
    ],
  };
}

@Injectable()
export class JobsService {
  constructor(private readonly repository: JobsRepository) {}

  async list(u: User, q: any) {
    const p = page(q);
    const filters = parse(listFilters, q);
    const where = this.listWhere(u, filters);
    const rows = this.repository.job.findMany({
      where,
      include: {
        owner: { select: { id: true, fullName: true } },
        groups: {
          where: u.role === "ADMIN" ? undefined : { groupId: u.groupId ?? NO_GROUP },
          include: {
            group: { select: { id: true, name: true } },
            _count: { select: { assignments: { where: { active: true } } } },
          },
        },
      },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    const withStats = filters.includeStats === "true"
      ? rows.then((jobs) => this.attachStats(u, jobs))
      : rows;
    if (filters.includeTotal !== "true") return withStats;
    const [data, total] = await Promise.all([
      withStats,
      this.repository.job.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
  }

  /** Status tabs and headline figures for the positions screen, in the caller's scope. */
  async summary(u: User, q: any) {
    const filters = parse(listFilters.pick({ mine: true }), q);
    const scope = this.listWhere(u, filters);
    const open: Prisma.JobWhereInput = { AND: [scope, { status: "OPEN" }] };
    const now = new Date();
    const soon = new Date(now.valueOf() + DEADLINE_SOON_DAYS * DAY);
    const applications = this.applicationScope(u);
    const [statuses, openJobs, nearDeadline, pipeline, hired] = await Promise.all([
      this.repository.job.groupBy({ by: ["status"], where: scope, _count: { _all: true } }),
      this.repository.job.findMany({
        where: open,
        select: {
          headcount: true,
          groups: {
            where: { active: true, ...(u.role === "ADMIN" ? {} : { groupId: u.groupId ?? NO_GROUP }) },
            select: { quota: true, _count: { select: { assignments: { where: { active: true } } } } },
          },
        },
      }),
      this.repository.job.count({ where: { AND: [open, { deadline: { gte: now, lt: soon } }] } }),
      this.repository.application.count({
        where: { ...applications, status: { in: ACTIVE_STATUSES }, job: open },
      }),
      this.repository.application.count({ where: { ...applications, status: "HIRED", job: open } }),
    ]);
    const quota = openJobs.reduce(
      (sum, job) => sum + (u.role === "ADMIN" ? job.headcount : job.groups.reduce((total, row) => total + row.quota, 0)),
      0,
    );
    return {
      statuses: Object.fromEntries(statuses.map((row) => [row.status, row._count._all])),
      openJobs: openJobs.length,
      quota,
      hired,
      pipeline,
      nearDeadline,
      unassigned: u.role === "HR_LEAD"
        ? openJobs.filter((job) => job.groups.some((row) => row._count.assignments === 0)).length
        : null,
    };
  }

  private listWhere(u: User, filters: Partial<z.infer<typeof listFilters>>): Prisma.JobWhereInput {
    const search = filters.search;
    const now = new Date();
    return {
      AND: [
        jobScope(u),
        { status: filters.status },
        ...(filters.groupId
          ? [{ groups: { some: { groupId: filters.groupId, active: true } } }]
          : []),
        ...(filters.assigned === "true"
          ? [{ groups: { some: { active: true, groupId: u.groupId ?? NO_GROUP } } }]
          : []),
        ...(filters.mine === "true"
          ? [{
              groups: {
                some: {
                  active: true,
                  groupId: u.groupId ?? NO_GROUP,
                  assignments: { some: { userId: u.id, active: true } },
                },
              },
            }]
          : []),
        ...(filters.ownerId ? [{ ownerId: filters.ownerId }] : []),
        ...(filters.deadline === "soon"
          ? [{ deadline: { gte: now, lt: new Date(now.valueOf() + DEADLINE_SOON_DAYS * DAY) } }]
          : filters.deadline === "overdue"
            ? [{ deadline: { lt: now } }]
            : filters.deadline === "none"
              ? [{ deadline: null }]
              : []),
        ...(search
          ? [{
              OR: [
                { code: { contains: search, mode: "insensitive" as const } },
                { title: { contains: search, mode: "insensitive" as const } },
              ],
            }]
          : []),
      ],
    };
  }

  /** Applications the caller may count: everything for admins, the group for leads, own files for recruiters. */
  private applicationScope(u: User): Prisma.ApplicationWhereInput {
    if (u.role === "ADMIN") return {};
    return {
      jobGroup: { groupId: u.groupId ?? NO_GROUP },
      ...(u.role === "RECRUITER" ? { ownerId: u.id } : {}),
    };
  }

  private async attachStats<T extends { id: string }>(u: User, jobs: T[]) {
    if (!jobs.length) return [];
    const counts = await this.repository.application.groupBy({
      by: ["jobId", "status"],
      where: { ...this.applicationScope(u), jobId: { in: jobs.map((job) => job.id) } },
      _count: { _all: true },
    });
    return jobs.map((job) => {
      const stages: Partial<Record<AppStatus, number>> = {};
      for (const row of counts) if (row.jobId === job.id) stages[row.status] = row._count._all;
      const total = Object.values(stages).reduce((sum, value) => sum + (value ?? 0), 0);
      return { ...job, stats: { stages, total, hired: stages.HIRED ?? 0 } };
    });
  }

  async detail(
    u: User,

    jid: string,
  ) {
    const j = await this.repository.job.findFirst({
      where: {
        id: jid,
        ...(u.role === "ADMIN"
          ? {}
          : {
              OR: [
                { ownerId: u.id, groups: { none: { active: true } } },
                {
                  groups: {
                    some: {
                      groupId:
                        u.groupId || "00000000-0000-0000-0000-000000000000",
                      active: true,
                    },
                  },
                },
              ],
            }),
      },
      include: {
        owner: { select: { id: true, fullName: true } },
        groups: {
          include: {
            group: { select: { name: true } },
            assignments: {
              where: { active: true, user: { status: "ACTIVE" } },
              select: { user: { select: { id: true, fullName: true, role: true } } },
              orderBy: { user: { fullName: "asc" } },
            },
            _count: {
              select: { applications: { where: { status: "HIRED" } } },
            },
          },
        },
      },
    });
    requireThat(j, "Job not found", "missing");
    const sharedAcrossGroups = u.role !== "ADMIN" && Boolean(u.groupId) &&
      (await this.repository.jobGroup.count({ where: { jobId: jid, active: true, groupId: { not: u.groupId! } } })) > 0;
    return { ...j, sharedAcrossGroups };
  }

  async create(u: User, body: unknown) {
    requireThat(u.role === "ADMIN" || (u.role === "HR_LEAD" && u.groupId), "Group required", "forbidden");
    const { allocations, ...fields } = parse(dataSchema.extend({
      allocations: z.array(z.object({ groupId: id, quota: z.number().int().positive() })).max(1, "Mỗi vị trí tuyển dụng chỉ thuộc một nhóm.").optional(),
    }), body);
    requireThat(u.role === "ADMIN" || allocations === undefined, "Cannot allocate", "forbidden");
    const groups = u.role === "ADMIN" ? allocations ?? [] : [{ groupId: u.groupId!, quota: fields.headcount }];
    const [group] = groups;
    requireThat(group, "Hãy chọn nhóm phụ trách vị trí tuyển dụng.");
    requireThat(group.quota <= fields.headcount,
      "HEADCOUNT_EXCEEDED", "conflict");
    return this.repository.job.create({
      data: {
        ...fields,
        ownerId: u.id,
        code: "JOB-" + randomUUID().slice(0, 8).toUpperCase(),
        groups: { create: groups },
      },
    });
  }

  async removeDraft(actor: User, jobId: string) {
    parse(id, jobId);
    try {
      return await this.repository.transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Job" WHERE id=${jobId}::uuid FOR UPDATE`;
        const job = await tx.job.findUnique({
          where: { id: jobId },
          select: { ownerId: true, status: true },
        });
        requireThat(job, "Job not found", "missing");
        requireThat(
          actor.role === "ADMIN" || job.ownerId === actor.id,
          "Job owner required",
          "forbidden",
        );
        requireThat(
          job.status === "DRAFT",
          "Chỉ có thể xóa vị trí ở trạng thái Bản nháp.",
          "conflict",
        );

        if (actor.role !== "ADMIN") {
          const outside = await tx.jobGroup.count({ where: { jobId, active: true, groupId: { not: actor.groupId ?? undefined } } });
          requireThat(actor.groupId && !outside, "Admin quản lý vị trí dùng chung.", "forbidden");
        }
        const [applications, mappings] = await Promise.all([
          tx.application.count({ where: { jobId } }),
          tx.formMapping.count({ where: { jobGroup: { jobId } } }),
        ]);
        requireThat(
          !applications && !mappings,
          "Vị trí đang có hồ sơ hoặc liên kết biểu mẫu.",
          "conflict",
        );

        await tx.jobAssignment.deleteMany({ where: { jobGroup: { jobId } } });
        await tx.jobGroup.deleteMany({ where: { jobId } });
        await tx.job.delete({ where: { id: jobId } });
        return { ok: true };
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2003"
      ) {
        requireThat(false, "Vị trí đang có dữ liệu liên kết.", "conflict");
      }
      throw error;
    }
  }

  async transition(
    u: User,

    jid: string,

    b: any,
  ) {
    const v = parse(z.object({ to: z.nativeEnum(JobStatus) }), b);
    return this.repository.transaction(async (t) => {
      await t.$queryRaw`SELECT id FROM "Job" WHERE id=${jid}::uuid FOR UPDATE`;
      const j = await t.job.findUnique({ where: { id: jid } });
      requireThat(j, "Job not found", "missing");
      await this.assertCanManageJob(t, u, j);
      requireThat(
        jobTransitions[j.status].includes(v.to),
        "Invalid job transition",
        "conflict",
      );
      if (v.to === "OPEN")
        requireThat(
          (await t.jobGroup.count({ where: { jobId: jid, active: true } })) > 0,
          "Allocate a group first",
          "conflict",
        );
      return t.job.update({ where: { id: jid }, data: { status: v.to } });
    });
  }

  async update(
    u: User,

    jid: string,

    b: any,
  ) {
    const v = parse(dataSchema.partial(), b);
    return this.repository.transaction(async (t) => {
      await t.$queryRaw`SELECT id FROM "Job" WHERE id=${jid}::uuid FOR UPDATE`;
      const j = await t.job.findUnique({ where: { id: jid } });
      requireThat(j, "Job not found", "missing");
      await this.assertCanManageJob(t, u, j);
      const sum = await t.jobGroup.aggregate({
        where: { jobId: jid, active: true },
        _sum: { quota: true },
      });
      requireThat(
        v.headcount === undefined || v.headcount >= (sum._sum.quota || 0),
        "Headcount below allocation",
        "conflict",
      );
      return t.job.update({ where: { id: jid }, data: v });
    });
  }

  private async assertCanManageJob(tx: Prisma.TransactionClient, actor: User, job: { id: string; ownerId: string }) {
    if (actor.role === "ADMIN") return;
    requireThat(actor.role === "HR_LEAD" && actor.groupId, "Group required", "forbidden");
    const groups = await tx.jobGroup.findMany({ where: { jobId: job.id, active: true }, select: { groupId: true } });
    requireThat(groups.length
      ? groups.every(({ groupId }) => groupId === actor.groupId)
      : job.ownerId === actor.id,
      "Admin quản lý thông tin và trạng thái chung của vị trí dùng chung hoặc ngoài nhóm.", "forbidden");
  }

  async duplicate(
    u: User,

    jid: string,
  ) {
    const j = await this.repository.job.findUnique({ where: { id: jid } });
    requireThat(j && (u.role === "ADMIN" || (u.groupId && j.ownerId === u.id)), "Job owner required", "forbidden");
    return this.repository.job.create({
      data: {
        ownerId: u.id,
        code: "JOB-" + randomUUID().slice(0, 8).toUpperCase(),
        title: j.title,
        department: j.department,
        description: j.description,
        skills: j.skills as any,
        level: j.level,
        headcount: j.headcount,
        ...(u.role === "HR_LEAD" && u.groupId ? { groups: { create: { groupId: u.groupId, quota: j.headcount } } } : {}),
      },
    });
  }

  async availableGroups(actor: User, jobId: string) {
    parse(id, jobId);
    const job = await this.repository.job.findUnique({
      where: { id: jobId },
      select: { ownerId: true, status: true },
    });
    requireThat(
      job && (actor.role === "ADMIN" || job.ownerId === actor.id),
      "Cannot allocate",
      "forbidden",
    );
    if (await this.repository.jobGroup.count({ where: { jobId, active: true } })) return [];
    return this.repository.group.findMany({
      where: { ...(actor.role === "ADMIN" ? {} : { id: actor.groupId ?? "00000000-0000-0000-0000-000000000000" }), jobGroups: { none: { jobId, active: true } } },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    });
  }

  /** Members of the lead's group who can be assigned to the job. */
  async assignableUsers(actor: User, jobId: string) {
    parse(id, jobId);
    requireThat(actor.role === "HR_LEAD" && actor.groupId, "Group required", "forbidden");
    const allocation = await this.repository.jobGroup.findFirst({
      where: { jobId, groupId: actor.groupId, active: true },
      select: { id: true },
    });
    requireThat(allocation, "Vị trí chưa được phân bổ cho nhóm của bạn.", "missing");
    return this.repository.user.findMany({
      where: { groupId: actor.groupId, status: "ACTIVE", role: { in: ["HR_LEAD", "RECRUITER"] } },
      select: { id: true, fullName: true, role: true },
      orderBy: { fullName: "asc" },
    });
  }

  /** Replace who works on the job inside the lead's group. Quota stays on the group allocation. */
  async assign(actor: User, jobId: string, body: unknown) {
    parse(id, jobId);
    const { userIds } = parse(
      z.object({ userIds: z.array(id).max(50).transform((ids) => [...new Set(ids)]) }),
      body,
    );
    requireThat(actor.role === "HR_LEAD" && actor.groupId, "Group required", "forbidden");
    return this.repository.transaction(async (tx) => {
      const allocation = await tx.jobGroup.findFirst({
        where: { jobId, groupId: actor.groupId!, active: true },
        select: { id: true, job: { select: { status: true } } },
      });
      requireThat(allocation, "Vị trí chưa được phân bổ cho nhóm của bạn.", "missing");
      requireThat(allocation.job.status !== "CLOSED", "Vị trí đã đóng.", "conflict");
      const members = userIds.length
        ? await tx.user.findMany({
            where: {
              id: { in: userIds },
              groupId: actor.groupId!,
              status: "ACTIVE",
              role: { in: ["HR_LEAD", "RECRUITER"] },
            },
            select: { id: true },
          })
        : [];
      requireThat(members.length === userIds.length, "Chỉ giao cho thành viên đang hoạt động trong nhóm.", "forbidden");
      await tx.jobAssignment.updateMany({
        where: { jobGroupId: allocation.id, userId: { notIn: userIds }, active: true },
        data: { active: false },
      });
      for (const userId of userIds) {
        await tx.jobAssignment.upsert({
          where: { jobGroupId_userId: { jobGroupId: allocation.id, userId } },
          create: { jobGroupId: allocation.id, userId },
          update: { active: true },
        });
      }
      return tx.jobAssignment.findMany({
        where: { jobGroupId: allocation.id, active: true },
        select: { user: { select: { id: true, fullName: true, role: true } } },
        orderBy: { user: { fullName: "asc" } },
      });
    });
  }

  async allocate(
    u: User,

    jid: string,

    gid: string,

    b: any,
  ) {
    const { quota, addOnly } = parse(
      z.object({
        quota: z.number().int().positive(),
        addOnly: z.boolean().optional(),
      }),
      b,
    );
    return this.repository.transaction(async (t) => {
      await t.$queryRaw`SELECT id FROM "Job" WHERE id=${jid}::uuid FOR UPDATE`;
      const j = await t.job.findUnique({ where: { id: jid } });
      requireThat(
        j && (u.role === "ADMIN" || (u.role === "HR_LEAD" && u.groupId === gid && j.ownerId === u.id)),
        "Cannot allocate",
        "forbidden",
      );
      const existing = await t.jobGroup.findUnique({
        where: { jobId_groupId: { jobId: jid, groupId: gid } },
        select: { active: true },
      });
      requireThat(!addOnly || !existing?.active,
        "Nhóm đã được phân bổ. Bấm vào số ở cột Chỉ tiêu để cập nhật.", "conflict");
      if (!existing?.active) {
        requireThat(
          !(await t.jobGroup.count({ where: { jobId: jid, active: true } })),
          "Vị trí đã có nhóm phụ trách. Hãy gỡ nhóm hiện tại trước khi chọn nhóm khác.",
          "conflict",
        );
      }
      const sum = await t.jobGroup.aggregate({
        where: { jobId: jid, active: true, groupId: { not: gid } },
        _sum: { quota: true },
      });
      requireThat(
        (sum._sum.quota || 0) + quota <= j.headcount,
        "HEADCOUNT_EXCEEDED",
        "conflict",
      );
      const hired = await t.application.count({
        where: { jobId: jid, jobGroup: { groupId: gid }, status: "HIRED" },
      });
      requireThat(quota >= hired, "Quota below hired", "conflict");
      return t.jobGroup.upsert({
        where: { jobId_groupId: { jobId: jid, groupId: gid } },
        create: { jobId: jid, groupId: gid, quota },
        update: { quota, active: true },
      });
    });
  }

  async unallocate(actor: User, jobId: string, groupId: string) {
    parse(id, jobId);
    parse(id, groupId);
    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Job" WHERE id=${jobId}::uuid FOR UPDATE`;
        const allocation = await tx.jobGroup.findUnique({
          where: { jobId_groupId: { jobId, groupId } },
          include: { job: { select: { ownerId: true, status: true } } },
        });
        requireThat(allocation, "Allocation not found", "missing");
        requireThat(
          actor.role === "ADMIN" || (actor.groupId === groupId && allocation.job.ownerId === actor.id),
          "Cannot remove allocation",
          "forbidden",
        );
        if (!allocation.active) return { ok: true };
        const [applications, mappings] = await Promise.all([
          tx.application.count({ where: { jobGroupId: allocation.id } }),
          tx.formMapping.count({
            where: { jobGroupId: allocation.id, form: { status: "CONNECTED" } },
          }),
        ]);
        requireThat(
          !applications && !mappings,
          "Allocation has application history or connected Forms",
          "conflict",
        );
        await tx.jobAssignment.updateMany({
          where: { jobGroupId: allocation.id },
          data: { active: false },
        });
        await tx.jobGroup.update({
          where: { id: allocation.id },
          data: { active: false },
        });
        return { ok: true };
      },
      { isolationLevel: "Serializable" },
    );
  }
}
