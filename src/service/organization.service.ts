import bcrypt from "bcryptjs";
import { randomBytes } from "node:crypto";
import { Prisma, User } from "@prisma/client";
import { z } from "zod";
import { smtpTransport } from "./integration-check.service";
import { SystemConfigService } from "./system-config.service";
import { inheritedConfig } from "../common/system-config-registry";
import {
  parse,
  id,
  email,
  text,
  safeUser,
  requireThat,
  token,
  hash,
  page,
} from "../common/core";
import { Injectable } from "@nestjs/common";
import { OrganizationRepository } from "../repo/organization.repository";
import { demoDocumentEnabled } from "../common/demo-document";

const groupFields = z.object({
  name: text.max(120),
  description: z
    .string()
    .trim()
    .max(240)
    .transform((value) => value || null)
    .optional(),
});

const transitionSchema = z.object({
  sourceId: id,
  temporaryId: id,
  applicationIds: z.array(id),
  jobIds: z.array(id),
  sharedJobIds: z.array(id),
  interviewIds: z.array(id).optional(),
});

const userListSchema = z.object({
  search: z.string().trim().max(120).optional(),
  role: z.enum(["ADMIN", "HR_LEAD", "RECRUITER"]).optional(),
  status: z.enum(["INVITED", "ACTIVE", "SUSPENDED", "DEACTIVATED"]).optional(),
  groupId: id.optional(),
  unassigned: z.enum(["true", "false"]).optional(),
  includeTotal: z.enum(["true", "false"]).optional(),
  includeStats: z.enum(["true", "false"]).optional(),
});

function openInterviewsFor(userId: string): Prisma.InterviewWhereInput {
  return {
    status: { in: ["PENDING", "SCHEDULED"] },
    OR: [{ coordinatorId: userId }, { coordinatorId: null, organizerId: userId }],
  };
}

@Injectable()
export class OrganizationService {
  constructor(
    private readonly repository: OrganizationRepository,
    private readonly config?: SystemConfigService,
  ) {}

  async list(u: User, q: any) {
    const p = page(q);
    const filters = parse(userListSchema, q ?? {});
    const isAdmin = u.role === "ADMIN";
    const search = filters.search;
    const where: Prisma.UserWhereInput = {
      ...(isAdmin
        ? filters.unassigned === "true"
          ? { groupId: null, role: { not: "ADMIN" } }
          : filters.groupId
            ? { groupId: filters.groupId }
            : {}
        : { groupId: u.groupId || "00000000-0000-0000-0000-000000000000" }),
      ...(filters.role ? { role: filters.role } : {}),
      ...(filters.status ? { status: filters.status } : {}),
      ...(search
        ? {
            OR: [
              { fullName: { contains: search, mode: "insensitive" } },
              { email: { contains: search, mode: "insensitive" } },
            ],
          }
        : {}),
    };
    const rows = this.repository.user.findMany({
      where,
      select: {
        ...safeUser,
        lastLoginAt: true,
        group: { select: { id: true, name: true } },
        google: { select: { status: true } },
      },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: { createdAt: "desc" },
    });
    const withStats = async () => {
      const users = await rows;
      if (filters.includeStats !== "true" || !users.length) return users;
      const ids = users.map((user) => user.id);
      const [owned, assigned] = await Promise.all([
        this.repository.application.groupBy({
          by: ["ownerId"],
          where: {
            ownerId: { in: ids },
            status: { in: ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"] },
          },
          _count: { _all: true },
        }),
        this.repository.jobAssignment.groupBy({
          by: ["userId"],
          where: {
            userId: { in: ids },
            active: true,
            jobGroup: { active: true, job: { status: "OPEN" } },
          },
          _count: { _all: true },
        }),
      ]);
      const ownedBy = new Map(owned.map((row) => [row.ownerId, row._count._all]));
      const assignedTo = new Map(assigned.map((row) => [row.userId, row._count._all]));
      return users.map((user) => ({
        ...user,
        activeApplications: ownedBy.get(user.id) ?? 0,
        openAssignments: assignedTo.get(user.id) ?? 0,
      }));
    };
    if (filters.includeTotal !== "true") return withStats();
    const [data, total] = await Promise.all([
      withStats(),
      this.repository.user.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
  }

  async groups(u: User) {
    const groups = await this.repository.group.findMany({
      where:
        u.role === "ADMIN"
          ? {}
          : { id: u.groupId || "00000000-0000-0000-0000-000000000000" },
      select: {
        id: true,
        name: true,
        description: true,
        driveBackupEnabledAt: true,
        users: { select: { ...safeUser, lastLoginAt: true } },
        _count: {
          select: {
            jobGroups: { where: { active: true, job: { status: "OPEN" } } },
          },
        },
      },
      orderBy: { name: "asc" },
    });
    if (!groups.length) return groups;
    const active = await this.repository.application.groupBy({
      by: ["jobGroupId"],
      where: {
        status: { in: ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"] },
        jobGroup: { groupId: { in: groups.map((group) => group.id) } },
      },
      _count: { _all: true },
    });
    const jobGroups = active.length
      ? await this.repository.jobGroup.findMany({
          where: { id: { in: active.map((row) => row.jobGroupId) } },
          select: { id: true, groupId: true },
        })
      : [];
    const groupOf = new Map(jobGroups.map((row) => [row.id, row.groupId]));
    const activeByGroup = new Map<string, number>();
    for (const row of active) {
      const groupId = groupOf.get(row.jobGroupId);
      if (groupId)
        activeByGroup.set(groupId, (activeByGroup.get(groupId) ?? 0) + row._count._all);
    }
    return groups.map(({ _count, ...group }) => ({
      ...group,
      openJobs: _count.jobGroups,
      activeApplications: activeByGroup.get(group.id) ?? 0,
      driveBackup: group.driveBackupEnabledAt ? "ENABLED" : "OFF",
    }));
  }

  async userDetail(actor: User, userId: string) {
    parse(id, userId);
    const isAdmin = actor.role === "ADMIN";
    requireThat(
      isAdmin || (actor.role === "HR_LEAD" && actor.groupId),
      "User not found",
      "missing",
    );
    const user = await this.repository.user.findFirst({
      where: { id: userId, ...(isAdmin ? {} : { groupId: actor.groupId }) },
      select: { ...safeUser, group: { select: { id: true, name: true } } },
    });
    requireThat(user, "User not found", "missing");
    return user;
  }

  async groupDetail(actor: User, groupId: string) {
    parse(id, groupId);
    requireThat(
      actor.role === "ADMIN" || actor.groupId === groupId,
      "Group not found",
      "missing",
    );
    const group = await this.repository.group.findUnique({
      where: { id: groupId },
      select: {
        id: true,
        name: true,
        description: true,
        driveBackupEnabledAt: true,
        driveBackupFolderId: true,
        leadTransition: actor.role !== "RECRUITER",
        users: { select: safeUser, orderBy: { fullName: "asc" } },
      },
    });
    requireThat(group, "Group not found", "missing");
    return group;
  }

  async leadTransition(actor: User, groupId: string) {
    const group = await this.groupDetail(actor, groupId);
    const transition = group.leadTransition ? parse(transitionSchema, group.leadTransition) : null;
    const sourceId = transition?.sourceId ?? group.users.find((user) =>
      user.role === "HR_LEAD" && user.status === "ACTIVE")?.id;
    if (!sourceId || (!transition && actor.role !== "ADMIN")) return { transition, jobs: [] };
    const jobs = await this.repository.transaction((tx) =>
      tx.job.findMany({
        where: { ownerId: sourceId, status: { not: "CLOSED" }, groups: { some: { groupId } } },
        select: { id: true, title: true, groups: { select: { groupId: true } } },
        orderBy: { title: "asc" },
      }),
    );
    return { transition, jobs: jobs.map(({ groups, ...job }) => ({
      ...job, shared: groups.some((assignment) => assignment.groupId !== groupId),
    })) };
  }

  async startLeadTransition(actor: User, groupId: string, body: unknown) {
    parse(id, groupId);
    const { temporaryId } = parse(z.object({ temporaryId: id }), body);
    requireThat(actor.role === "ADMIN" || (actor.role === "HR_LEAD" && actor.groupId === groupId),
      "Chỉ Admin hoặc trưởng nhóm hiện tại có thể chọn người tiếp nhận tạm.", "forbidden");

    return this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${groupId}::uuid FOR UPDATE`;
      const group = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
      requireThat(!group.leadTransition, "Nhóm đã có đợt bàn giao đang chờ Admin.", "conflict");
      const [source, temporary] = await Promise.all([
        tx.user.findFirst({ where: { ...(actor.role === "ADMIN" ? {} : { id: actor.id }), groupId, role: "HR_LEAD", status: "ACTIVE" } }),
        tx.user.findFirst({ where: { id: temporaryId, groupId, role: "RECRUITER", status: "ACTIVE" } }),
      ]);
      requireThat(source && temporary, "Chọn một chuyên viên đang hoạt động trong cùng nhóm.", "conflict");

      const applicationWhere = {
        ownerId: source.id,
        jobGroup: { groupId, active: true },
        status: { notIn: ["HIRED", "REJECTED", "WITHDRAWN"] },
      } satisfies Prisma.ApplicationWhereInput;
      const [applications, jobs] = await Promise.all([
        tx.application.findMany({ where: applicationWhere, select: { id: true } }),
        tx.job.findMany({
          where: { ownerId: source.id, status: { not: "CLOSED" } },
          select: { id: true, groups: { select: { groupId: true } } },
        }),
      ]);
      const applicationIds = applications.map(({ id }) => id);
      const jobIds = jobs.filter((job) => job.groups.every((group) => group.groupId === groupId)).map(({ id }) => id);
      const sharedJobIds = jobs.filter((job) => job.groups.some((group) => group.groupId !== groupId)).map(({ id }) => id);
      await tx.application.updateMany({
        where: { ...applicationWhere, id: { in: applicationIds } },
        data: { ownerId: temporaryId },
      });
      const interviewIds = await this.handoverInterviews(tx, groupId, source.id, temporaryId);
      await tx.group.update({
        where: { id: groupId },
        data: { leadTransition: { sourceId: source.id, temporaryId, applicationIds, jobIds, sharedJobIds, interviewIds } },
      });
      return { applicationCount: applicationIds.length, jobCount: jobIds.length, sharedJobCount: sharedJobIds.length, interviewsTransferred: interviewIds.length };
    }, { isolationLevel: "Serializable" });
  }

  async appointGroupLead(actor: User, groupId: string, body: unknown) {
    requireThat(actor.role === "ADMIN", "Forbidden", "forbidden");
    parse(id, groupId);
    const { successorId, includeSharedJobs, keepOutgoing, transferWork, expectedSourceId } = parse(z.object({
      successorId: id,
      includeSharedJobs: z.boolean().optional(),
      keepOutgoing: z.boolean().default(false),
      transferWork: z.boolean().default(false),
      expectedSourceId: id.optional(),
    }), body);

    return this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${groupId}::uuid FOR UPDATE`;
      const group = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
      const transition = group.leadTransition ? parse(transitionSchema, group.leadTransition) : null;
      const source = transition ?? await tx.user.findFirst({
        where: { groupId, role: "HR_LEAD", status: "ACTIVE" },
        select: { id: true },
      }).then((lead) => lead && { sourceId: lead.id });
      requireThat(source, "Nhóm chưa có trưởng nhóm để thay.", "conflict");
      const { sourceId } = source;
      requireThat(!expectedSourceId || expectedSourceId === sourceId,
        "Trưởng nhóm đã thay đổi. Hãy tải lại thông tin nhóm.", "conflict");
      requireThat(successorId !== sourceId, "Chọn một trưởng nhóm mới.", "conflict");
      const successor = await tx.user.findFirst({
        where: {
          id: successorId, status: "ACTIVE", role: { in: ["RECRUITER", "HR_LEAD"] },
          OR: [{ groupId }, { groupId: null }],
        },
      });
      requireThat(successor, "Người được bổ nhiệm phải đang hoạt động và thuộc nhóm này hoặc chưa có nhóm.", "conflict");
      const otherLead = await tx.user.findFirst({
        where: { groupId, role: "HR_LEAD", status: { not: "DEACTIVATED" },
          id: { notIn: [sourceId, successorId] } },
      });
      requireThat(!otherLead, "Nhóm đã có trưởng nhóm khác. Hãy kiểm tra lại.", "conflict");

      let applicationCount = 0;
      let interviewsTransferred = 0;
      if (!keepOutgoing || transferWork) {
        const applications = await tx.application.updateMany({
          where: {
            OR: [
              { ownerId: sourceId },
              ...(transition ? [{ id: { in: transition.applicationIds }, ownerId: transition.temporaryId }] : []),
            ],
            jobGroup: { groupId, active: true },
            status: { notIn: ["HIRED", "REJECTED", "WITHDRAWN"] },
          },
          data: { ownerId: successorId },
        });
        applicationCount = applications.count;
        const fromOutgoing = await this.handoverInterviews(tx, groupId, sourceId, successorId);
        const fromTemporary = transition
          ? await this.handoverInterviews(tx, groupId, transition.temporaryId, successorId, transition.interviewIds ?? [])
          : [];
        interviewsTransferred = fromOutgoing.length + fromTemporary.length;
      }
      const jobs = await tx.job.updateMany({
        where: {
          groups: includeSharedJobs ? { some: { groupId } } : { some: { groupId }, every: { groupId } },
          ownerId: sourceId,
          status: { not: "CLOSED" },
        },
        data: { ownerId: successorId },
      });
      const outgoing = await tx.user.findFirst({ where: { id: sourceId, groupId }, select: { id: true } });
      if (keepOutgoing) {
        requireThat(outgoing, "Trưởng nhóm trước đó đã rời nhóm.", "conflict");
        await tx.user.update({ where: { id: outgoing.id, groupId, role: "HR_LEAD" }, data: { role: "RECRUITER" } });
      } else if (outgoing) {
        await this.detachMember(tx, groupId, outgoing.id, true);
      }
      await tx.user.update({
        where: { id: successorId, groupId: successor.groupId, status: "ACTIVE", role: successor.role },
        data: { role: "HR_LEAD", groupId },
      });
      await tx.group.update({ where: { id: groupId }, data: { leadTransition: Prisma.DbNull } });
      await tx.operation.create({
        data: {
          key: `lead-appointment:${token()}`, type: "GROUP_LEAD_APPOINTMENT", status: "SUCCEEDED",
          payload: { actorId: actor.id, groupId, successorId, ...transition, sourceId, keepOutgoing,
            applicationCount, jobCount: jobs.count },
        },
      });
      return { applicationCount, jobCount: jobs.count, sharedJobCount: transition?.sharedJobIds.length ?? 0, interviewsTransferred };
    }, { isolationLevel: "Serializable" });
  }

  create(body: unknown) {
    const { memberIds, ...fields } = parse(
      groupFields.extend({ memberIds: z.array(id).optional() }),
      body,
    );
    return this.repository.transaction(
      async (tx) => {
        const group = await tx.group.create({ data: fields });
        for (const userId of new Set(memberIds)) {
          await this.assignMember(tx, group.id, userId, true);
        }
        return group;
      },
      { isolationLevel: "Serializable" },
    );
  }

  availableMembers(actor: User, groupId: string) {
    parse(id, groupId);
    requireThat(
      actor.role === "HR_LEAD" && actor.groupId === groupId,
      "Group forbidden",
      "forbidden",
    );
    return this.repository.user.findMany({
      where: { groupId: null, role: "RECRUITER", status: { not: "DEACTIVATED" } },
      select: { id: true, fullName: true, email: true, role: true, status: true },
      orderBy: { fullName: "asc" },
    });
  }

  updateGroup(actor: User, groupId: string, body: unknown) {
    parse(id, groupId);
    const isAdmin = actor.role === "ADMIN";
    requireThat(
      isAdmin || (actor.role === "HR_LEAD" && actor.groupId === groupId),
      "Group forbidden",
      "forbidden",
    );
    const { memberIds, removeMemberIds, driveBackupEnabled, ...fields } = parse(
      groupFields.partial().extend({
        driveBackupEnabled: z.boolean().optional(),
        memberIds: z.array(id).optional(),
        removeMemberIds: z.array(id).optional(),
      }),
      body,
    );
    requireThat(
      isAdmin || (fields.name === undefined && fields.description === undefined),
      "Only administrators can edit group information",
      "forbidden",
    );
    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${groupId}::uuid FOR UPDATE`;
        const current = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
        const group = isAdmin || driveBackupEnabled !== undefined
          ? await tx.group.update({ where: { id: groupId }, data: {
              ...fields,
              driveBackupEnabledAt: driveBackupEnabled === undefined
                ? undefined
                : driveBackupEnabled ? current.driveBackupEnabledAt ?? new Date() : null,
            } })
          : current;
        for (const userId of new Set(removeMemberIds)) {
          await this.detachMember(tx, groupId, userId, isAdmin);
        }
        for (const userId of new Set(memberIds)) {
          await this.assignMember(tx, group.id, userId, isAdmin);
        }
        return group;
      },
      { isolationLevel: "Serializable" },
    );
  }

  async updateUser(actor: User, userId: string, body: unknown) {
    requireThat(actor.role === "ADMIN", "Forbidden", "forbidden");
    parse(id, userId);
    const { fullName, role } = parse(
      z.object({
        fullName: z.string().trim().min(1).max(120),
        role: z.enum(["ADMIN", "HR_LEAD", "RECRUITER"]).optional(),
      }),
      body,
    );
    return this.repository.transaction(
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: { role: true, groupId: true },
        });
        requireThat(user, "User not found", "missing");
        const roleChanged = role !== undefined && role !== user.role;
        if (roleChanged) {
          requireThat(user.role !== "ADMIN" && role !== "ADMIN",
            "Chỉ được đổi giữa Chuyên viên tuyển dụng và Trưởng nhóm tuyển dụng.", "forbidden");
          requireThat(user.groupId === null,
            "Chỉ đổi được vai trò khi tài khoản chưa thuộc nhóm.", "conflict");
        }
        return tx.user.update({
          where: { id: userId, ...(roleChanged ? { groupId: null, role: user.role } : {}) },
          data: { fullName, ...(roleChanged ? { role } : {}) },
          select: safeUser,
        });
      },
      { isolationLevel: "Serializable" },
    );
  }

  async removeMember(actor: User, groupId: string, userId: string) {
    parse(id, groupId);
    parse(id, userId);
    requireThat(
      actor.role === "ADMIN" ||
        (actor.role === "HR_LEAD" && actor.groupId === groupId),
      "Group forbidden",
      "forbidden",
    );
    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${groupId}::uuid FOR UPDATE`;
        await this.detachMember(tx, groupId, userId, actor.role === "ADMIN");
        return { ok: true };
      },
      { isolationLevel: "Serializable" },
    );
  }

  async leaveGroup(actor: User) {
    requireThat(actor.role === "HR_LEAD" || actor.role === "RECRUITER", "Forbidden", "forbidden");
    const groupId = actor.groupId;
    if (!groupId) return { ok: true };

    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${groupId}::uuid FOR UPDATE`;
        await this.detachMember(tx, groupId, actor.id, true);
        return { ok: true };
      },
      { isolationLevel: "Serializable" },
    );
  }

  private async handoverInterviews(
    tx: Prisma.TransactionClient, groupId: string, sourceId: string, recipientId: string,
    limitedTo?: string[],
  ) {
    if (sourceId === recipientId || limitedTo?.length === 0) return [];
    const where = { ...openInterviewsFor(sourceId), application: { jobGroup: { groupId } },
      ...(limitedTo ? { id: { in: limitedTo } } : {}) };
    const interviews = await tx.interview.findMany({ where, select: { id: true } });
    if (!interviews.length) return [];
    const interviewIds = interviews.map(({ id }) => id);
    const changed = await tx.interview.updateMany({
      where: { ...where, id: { in: interviewIds } }, data: { coordinatorId: recipientId },
    });
    requireThat(changed.count === interviewIds.length, "Lịch phỏng vấn đã thay đổi. Hãy thử lại.", "conflict");
    await tx.operation.create({
      data: {
        key: `interview-handover:${token()}`, type: "INTERVIEW_HANDOVER", status: "SUCCEEDED",
        payload: { recipientId, groupId, interviewIds },
      },
    });
    return interviewIds;
  }

  private async detachMember(
    tx: Prisma.TransactionClient,
    groupId: string,
    userId: string,
    canRemoveLead: boolean,
  ) {
    const member = await tx.user.findFirst({
      where: { id: userId, groupId },
      select: { role: true },
    });
    requireThat(member, "Member not found", "missing");
    requireThat(
      canRemoveLead || member.role === "RECRUITER",
      "Only recruiters",
      "forbidden",
    );
    const [applications, jobs, interviews] = await Promise.all([
      tx.application.count({
        where: {
          ownerId: userId,
          jobGroup: { groupId },
          status: { notIn: ["HIRED", "REJECTED", "WITHDRAWN"] },
        },
      }),
      tx.job.count({
        where: { ownerId: userId, status: { not: "CLOSED" } },
      }),
      tx.interview.count({
        where: openInterviewsFor(userId),
      }),
    ]);
    const group = jobs && member.role === "HR_LEAD"
      ? await tx.group.findUnique({ where: { id: groupId }, select: { leadTransition: true } })
      : null;
    const awaitingAppointment = group?.leadTransition &&
      parse(transitionSchema, group.leadTransition).sourceId === userId;
    const pending = [
      applications ? `${applications} hồ sơ đang xử lý` : null,
      jobs ? `${jobs} vị trí tuyển dụng chưa đóng` : null,
      interviews ? `${interviews} lịch phỏng vấn chờ xử lý` : null,
    ].filter(Boolean);
    requireThat(
      pending.length === 0,
      `Thành viên còn ${pending.join(", ")}. ${awaitingAppointment
        ? "Admin cần hoàn tất Bổ nhiệm trưởng nhóm để chuyển các vị trí thuộc đợt bàn giao trước khi rời nhóm."
        : "Hãy xử lý trước khi gỡ khỏi nhóm."}`,
      "conflict",
    );
    const ownedForms = { googleAccount: { userId } };
    await tx.googleForm.updateMany({
      where: ownedForms,
      data: { status: "DISCONNECTED" },
    });
    await tx.formMapping.deleteMany({
      where: { form: ownedForms, jobGroup: { groupId } },
    });
    await tx.user.update({
      where: { id: userId },
      data: { groupId: null },
    });
  }

  async handover(actor: User, userId: string, body: unknown) {
    parse(id, userId);
    const { replacementUserId, transferJobs } = parse(
      z.object({ replacementUserId: id, transferJobs: z.boolean().optional() }),
      body,
    );
    requireThat(userId !== replacementUserId, "Select a different recruiter");
    requireThat(
      actor.role === "ADMIN" || actor.role === "HR_LEAD",
      "Forbidden",
      "forbidden",
    );
    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "User" WHERE id IN (${userId}::uuid, ${replacementUserId}::uuid) ORDER BY id FOR UPDATE`;
        const source = await tx.user.findUnique({ where: { id: userId } });
        const replacement = await tx.user.findUnique({
          where: { id: replacementUserId },
        });
        requireThat(
          source?.groupId &&
            (source.role === "RECRUITER" ||
              (source.role === "HR_LEAD" && (actor.role === "ADMIN" || actor.id === source.id))) &&
            (actor.role === "ADMIN" || actor.groupId === source.groupId),
          "Recruiter not found",
          "missing",
        );
        const groupId = source.groupId;
        requireThat(
          replacement?.groupId === groupId &&
            replacement.status === "ACTIVE" &&
            (replacement.role === "RECRUITER" || replacement.role === "HR_LEAD"),
          "Người nhận bàn giao phải đang hoạt động, có vai trò phù hợp và thuộc cùng nhóm.",
          "conflict",
        );
        requireThat(!transferJobs || replacement.role === "HR_LEAD",
          "Chọn trưởng nhóm đang hoạt động để bàn giao vị trí tuyển dụng.", "conflict");
        const where: Prisma.ApplicationWhereInput = {
          ownerId: userId,
          jobGroup: { groupId },
          status: { notIn: ["HIRED", "REJECTED", "WITHDRAWN"] },
        };
        const work = await tx.application.findMany({
          where,
          select: { jobGroupId: true },
          distinct: ["jobGroupId"],
        });
        const jobGroupIds = work.map((application) => application.jobGroupId);
        const allowed = await tx.jobGroup.count({
          where: { id: { in: jobGroupIds }, groupId, active: true },
        });
        requireThat(
          allowed === jobGroupIds.length,
          "All affected Jobs must be allocated to the group",
          "conflict",
        );
        const update = await tx.application.updateMany({
          where,
          data: { ownerId: replacementUserId },
        });
        const jobs = transferJobs ? await tx.job.updateMany({
          where: { ownerId: userId, status: { not: "CLOSED" }, groups: { every: { groupId } } },
          data: { ownerId: replacementUserId },
        }) : null;
        const interviewsTransferred = (await this.handoverInterviews(tx, groupId, userId, replacementUserId)).length;
        if (update.count || jobs?.count) {
          await tx.operation.create({
            data: {
              key: `handover:${token()}`,
              type: "APPLICATION_HANDOVER",
              status: "SUCCEEDED",
              payload: {
                actorId: actor.id,
                previousOwnerId: userId,
                replacementUserId,
                transferred: update.count,
                interviewsTransferred,
                ...(jobs ? { jobsTransferred: jobs.count } : {}),
              },
            },
          });
        }
        return { transferred: update.count, ...(jobs ? { jobsTransferred: jobs.count } : {}), interviewsTransferred };
      },
      { isolationLevel: "Serializable" },
    );
  }

  async member(
    u: User,

    g: string,

    uid: string,
  ) {
    parse(id, g);
    parse(id, uid);
    requireThat(
      u.role === "ADMIN" || u.groupId === g,
      "Group forbidden",
      "forbidden",
    );
    return this.repository.transaction(
      async (t) => {
        await t.$queryRaw`SELECT id FROM "Group" WHERE id=${g}::uuid FOR UPDATE`;
        return this.assignMember(t, g, uid, u.role === "ADMIN");
      },
      { isolationLevel: "Serializable" },
    );
  }

  private async assignMember(
    tx: Prisma.TransactionClient,
    groupId: string,
    userId: string,
    canAssignLead: boolean,
  ) {
    const member = await tx.user.findUnique({ where: { id: userId } });
    requireThat(
      member &&
        member.role !== "ADMIN" &&
        (!member.groupId || member.groupId === groupId),
      "Tài khoản không hợp lệ hoặc đã thuộc nhóm khác.",
      "conflict",
    );
    requireThat(
      canAssignLead || (member.role === "RECRUITER" && member.status !== "DEACTIVATED"),
      "Only recruiters",
      "forbidden",
    );
    if (member.role === "HR_LEAD") {
      const group = await tx.group.findUniqueOrThrow({
        where: { id: groupId }, select: { leadTransition: true },
      });
      requireThat(!group.leadTransition || member.groupId === groupId,
        "Hãy dùng Bổ nhiệm trưởng nhóm để hoàn tất đợt bàn giao tạm.", "conflict");
      const existingLead = await tx.user.findFirst({
        where: {
          groupId,
          role: "HR_LEAD",
          id: { not: userId },
          status: { not: "DEACTIVATED" },
        },
      });
      requireThat(!existingLead, "Nhóm đã có trưởng nhóm.", "conflict");
    }

    return tx.user.update({
      where: { id: userId },
      data: { groupId },
      select: safeUser,
    });
  }

  async invite(
    u: User,

    b: any,
  ) {
    requireThat(u.role === "ADMIN", "Forbidden invitation", "forbidden");
    requireThat(
      !demoDocumentEnabled(),
      "Live SMTP invitations are disabled in fixture databases",
      "conflict",
    );
    const v = parse(
      z.object({
        email,
        fullName: text.max(120),
        role: z.enum(["HR_LEAD", "RECRUITER"]),
        groupId: id.optional(),
      }),
      b,
    );
    const smtp = (await this.config?.snapshot()) ?? inheritedConfig();
    requireThat(
      smtp.SMTP_ENABLED && smtp.SMTP_HOST && smtp.SMTP_FROM,
      "SMTP not configured",
    );
    const raw = token();
    const m = await this.repository.transaction(
      async (t) => {
        if (v.groupId) {
          await t.$queryRaw`SELECT id FROM "Group" WHERE id=${v.groupId}::uuid FOR UPDATE`;
          if (v.role === "HR_LEAD")
            requireThat(
              !(await t.user.findFirst({
                where: {
                  groupId: v.groupId,
                  role: "HR_LEAD",
                  status: { not: "DEACTIVATED" },
                },
              })),
              "Group already has lead",
              "conflict",
            );
        }
        const user = await t.user.create({ data: v, select: safeUser });
        await t.invitation.create({
          data: {
            userId: user.id,
            tokenHash: hash(raw),
            expiresAt: new Date(Date.now() + 86400000),
          },
        });
        return user;
      },
      { isolationLevel: "Serializable" },
    );
    try {
      await smtpTransport(smtp).sendMail({
        from: String(smtp.SMTP_FROM),
        to: m.email,
        subject: "HireFlow invitation",
        text: `Activate your account: ${process.env.APP_ORIGIN}/activate#token=${raw}`,
      });
    } catch {
      await this.repository.invitation.updateMany({
        where: { userId: m.id },
        data: { revokedAt: new Date() },
      });
      return { user: m, delivery: "FAILED_REINVITE_REQUIRED" };
    }
    return { user: m, delivery: "SENT" };
  }

  async resetPassword(actor: User, userId: string) {
    requireThat(actor.role === "ADMIN", "Forbidden", "forbidden");
    parse(id, userId);
    requireThat(
      !demoDocumentEnabled(),
      "Live SMTP is disabled in fixture databases",
      "conflict",
    );
    const smtp = (await this.config?.snapshot()) ?? inheritedConfig();
    requireThat(
      smtp.SMTP_ENABLED && smtp.SMTP_HOST && smtp.SMTP_FROM,
      "SMTP not configured",
    );

    const temporaryPassword = randomBytes(18).toString("base64url");
    const temporaryPasswordHash = await bcrypt.hash(temporaryPassword, 12);
    const recipient = await this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${userId}::uuid FOR UPDATE`;
      const user = await tx.user.findUnique({
        where: { id: userId },
        select: safeUser,
      });
      requireThat(
        user && user.status === "ACTIVE" && user.role !== "ADMIN",
        "Chỉ có thể đặt lại mật khẩu cho nhân viên đang hoạt động.",
        "conflict",
      );
      await tx.user.update({
        where: { id: userId },
        data: {
          temporaryPasswordHash,
          temporaryPasswordExpiresAt: new Date(Date.now() + 30 * 60_000),
          passwordResetTokenHash: null,
          passwordResetTokenExpiresAt: null,
        },
      });
      return user.email;
    });

    const transport = smtpTransport(smtp);
    try {
      await transport.sendMail({
        from: String(smtp.SMTP_FROM),
        to: recipient,
        subject: "Mật khẩu tạm HireFlow",
        text: `Đăng nhập vào HireFlow tại ${process.env.APP_ORIGIN}/login bằng mật khẩu tạm sau: ${temporaryPassword}

Mật khẩu có hiệu lực 30 phút và chỉ dùng một lần. Sau khi đăng nhập, bạn sẽ được yêu cầu tạo mật khẩu mới.`,
      });
    } catch {
      await this.repository.user.updateMany({
        where: {
          id: userId,
          temporaryPasswordHash,
          temporaryPasswordExpiresAt: { not: null },
        },
        data: { temporaryPasswordHash: null, temporaryPasswordExpiresAt: null },
      });
      requireThat(
        false,
        "Chưa gửi được mật khẩu tạm. Kiểm tra cấu hình SMTP.",
        "conflict",
      );
    } finally {
      transport.close();
    }
    return { ok: true };
  }

  async deactivate(
    u: User,

    uid: string,
  ) {
    requireThat(u.role === "ADMIN", "Forbidden", "forbidden");
    parse(id, uid);
    requireThat(u.id !== uid, "Cannot deactivate yourself");
    return this.repository.transaction(
      async (t) => {
        await t.$queryRaw`SELECT id FROM "User" WHERE id=${uid}::uuid FOR UPDATE`;
        const active = await t.application.count({
          where: {
            ownerId: uid,
            status: { notIn: ["HIRED", "REJECTED", "WITHDRAWN"] },
          },
        });
        const jobs = await t.job.count({
          where: { ownerId: uid, status: { not: "CLOSED" } },
        });
        const interviews = await t.interview.count({
          where: openInterviewsFor(uid),
        });
        requireThat(
          !active && !jobs && !interviews,
          "Handover required",
          "conflict",
        );
        await t.session.updateMany({
          where: { userId: uid },
          data: { revokedAt: new Date() },
        });
        await t.invitation.updateMany({
          where: { userId: uid },
          data: { revokedAt: new Date() },
        });
        await t.jobAssignment.updateMany({
          where: { userId: uid },
          data: { active: false },
        });
        await t.googleAccount.updateMany({
          where: { userId: uid },
          data: { status: "DISCONNECTED" },
        });
        return t.user.update({
          where: { id: uid },
          data: {
            status: "DEACTIVATED",
            temporaryPasswordHash: null,
            temporaryPasswordExpiresAt: null,
            passwordResetTokenHash: null,
            passwordResetTokenExpiresAt: null,
          },
          select: safeUser,
        });
      },
      { isolationLevel: "Serializable" },
    );
  }

  async reactivate(actor: User, userId: string) {
    requireThat(actor.role === "ADMIN", "Forbidden", "forbidden");
    parse(id, userId);
    return this.repository.transaction(
      async (tx) => {
        const user = await tx.user.findUnique({
          where: { id: userId },
          select: {
            status: true,
            passwordHash: true,
            groupId: true,
            role: true,
          },
        });
        requireThat(user, "User not found", "missing");
        requireThat(
          user.status === "DEACTIVATED" && user.passwordHash,
          "Only a deactivated account with a password can be reactivated",
          "conflict",
        );
        if (user.role === "HR_LEAD" && user.groupId) {
          await tx.$queryRaw`SELECT id FROM "Group" WHERE id=${user.groupId}::uuid FOR UPDATE`;
          const lead = await tx.user.findFirst({
            where: {
              groupId: user.groupId,
              id: { not: userId },
              role: "HR_LEAD",
              status: { not: "DEACTIVATED" },
            },
            select: { id: true },
          });
          requireThat(!lead, "Group already has lead", "conflict");
        }
        return tx.user.update({
          where: { id: userId },
          data: { status: "ACTIVE" },
          select: safeUser,
        });
      },
      { isolationLevel: "Serializable" },
    );
  }

  async accounts(summary = false) {
    const byStatus = this.repository.user.groupBy({
      by: ["status"],
      _count: { _all: true },
    });
    if (!summary) return byStatus;

    const [statuses, roles, groups] = await Promise.all([
      byStatus,
      this.repository.user.groupBy({ by: ["role"], _count: { _all: true } }),
      this.repository.group.count(),
    ]);
    return { statuses, roles, groups };
  }
}
