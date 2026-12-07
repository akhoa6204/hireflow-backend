import { User, JobStatus, Prisma } from "@prisma/client";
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

@Injectable()
export class JobsService {
  constructor(private readonly repository: JobsRepository) {}

  async list(
    u: User,

    q: any,
  ) {
    const p = page(q);
    const filters = parse(
      z.object({
        status: z.nativeEnum(JobStatus).optional(),
        search: z.string().trim().min(1).max(120).optional(),
        groupId: id.optional(),
        assigned: z.enum(["true", "false"]).optional(),
        includeTotal: z.enum(["true", "false"]).optional(),
      }),
      q,
    );
    const scope: Prisma.JobWhereInput =
      u.role === "ADMIN"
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
          };
    const search = filters.search;
    const where: Prisma.JobWhereInput = {
      AND: [
        scope,
        { status: filters.status },
        ...(filters.groupId
          ? [{ groups: { some: { groupId: filters.groupId, active: true } } }]
          : []),
        ...(filters.assigned === "true"
          ? [
              {
                groups: {
                  some: {
                    active: true,
                    groupId:
                      u.groupId ?? "00000000-0000-0000-0000-000000000000",
                  },
                },
              },
            ]
          : []),
        ...(search
          ? [
              {
                OR: [
                  { code: { contains: search, mode: "insensitive" as const } },
                  { title: { contains: search, mode: "insensitive" as const } },
                ],
              },
            ]
          : []),
      ],
    };
    const rows = this.repository.job.findMany({
      where,
      include: { groups: u.role === "ADMIN" ? true : { where: { groupId: u.groupId ?? "00000000-0000-0000-0000-000000000000" } } },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (filters.includeTotal !== "true") return rows;
    const [data, total] = await Promise.all([
      rows,
      this.repository.job.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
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
        groups: {
          include: {
            group: { select: { name: true } },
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
