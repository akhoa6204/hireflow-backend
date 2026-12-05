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

@Injectable()
export class OrganizationService {
  constructor(
    private readonly repository: OrganizationRepository,
    private readonly config?: SystemConfigService,
  ) {}

  list(
    u: User,

    q: any,
  ) {
    const p = page(q);
    return this.repository.user.findMany({
      where:
        u.role === "ADMIN"
          ? q.unassigned === "true"
            ? { groupId: null, role: { not: "ADMIN" } }
            : {}
          : { groupId: u.groupId || "00000000-0000-0000-0000-000000000000" },
      select: safeUser,
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: { createdAt: "desc" },
    });
  }

  groups(u: User) {
    return this.repository.group.findMany({
      where:
        u.role === "ADMIN"
          ? {}
          : { id: u.groupId || "00000000-0000-0000-0000-000000000000" },
      include: { users: { select: safeUser } },
    });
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
        users: { select: safeUser, orderBy: { fullName: "asc" } },
      },
    });
    requireThat(group, "Group not found", "missing");
    return group;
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
    const { memberIds, removeMemberIds, ...fields } = parse(
      groupFields.partial().extend({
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
        const group = isAdmin
          ? await tx.group.update({ where: { id: groupId }, data: fields })
          : await tx.group.findUniqueOrThrow({ where: { id: groupId } });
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
          select: { role: true },
        });
        requireThat(user, "User not found", "missing");
        requireThat(
          !role || role === user.role,
          "Existing account roles are fixed",
          "conflict",
        );
        return tx.user.update({
          where: { id: userId },
          data: { fullName },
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
    const [forms, applications, jobs, interviews] = await Promise.all([
      tx.formMapping.count({
        where: {
          jobGroup: { groupId },
          form: { status: "CONNECTED", googleAccount: { userId } },
        },
      }),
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
        where: {
          organizerId: userId,
          status: { in: ["PENDING", "SCHEDULED"] },
        },
      }),
    ]);
    requireThat(
      !forms && !applications && !jobs && !interviews,
      "Cần bàn giao công việc trước khi gỡ thành viên khỏi nhóm.",
      "conflict",
    );
    await tx.user.update({
      where: { id: userId },
      data: { groupId: null },
    });
  }

  async handover(actor: User, userId: string, body: unknown) {
    parse(id, userId);
    const { replacementUserId } = parse(
      z.object({ replacementUserId: id }),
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
            source.role === "RECRUITER" &&
            (actor.role === "ADMIN" || actor.groupId === source.groupId),
          "Recruiter not found",
          "missing",
        );
        const groupId = source.groupId;
        requireThat(
          replacement?.groupId === groupId &&
            replacement.status === "ACTIVE" &&
            replacement.role === "RECRUITER",
          "Replacement must be an active recruiter in the same group",
          "conflict",
        );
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
        if (update.count) {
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
              },
            },
          });
        }
        return { transferred: update.count };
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
          where: { organizerId: uid, status: { in: ["PENDING", "SCHEDULED"] } },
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
