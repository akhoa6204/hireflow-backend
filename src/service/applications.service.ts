import { randomUUID } from "crypto";
import { Injectable, Logger } from "@nestjs/common";
import { User, AppStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import {
  parse,
  id,
  text,
  page,
  requireThat,
  appAccess,
  assigned,
} from "../common/core";

import { ApplicationsRepository } from "../repo/applications.repository";
import { addVietnamCalendarMonths } from "../common/retention";

import { SystemConfigService } from "./system-config.service";
import { removeCv, storeCv } from "../common/cv-storage";
import { applicationWhere, enrichApplications, listFilters, listOrder, STALE_DAYS } from "./application-list";

const terminal: AppStatus[] = ["HIRED", "REJECTED", "WITHDRAWN"];
export const next: Partial<Record<AppStatus, AppStatus[]>> = {
  SCREENING: ["INTERVIEW", "REJECTED", "WITHDRAWN"],
  INTERVIEW: ["EVALUATION", "REJECTED", "WITHDRAWN"],
  EVALUATION: ["OFFER", "REJECTED", "WITHDRAWN"],
  OFFER: ["HIRED", "REJECTED", "WITHDRAWN"],
};

@Injectable()
export class IntakeService {
  constructor(private readonly repository: ApplicationsRepository) {}
  async importReceipt(
    receiptId: string,
    jgId: string,
    person: {
      email: string;
      fullName: string;
      phone?: string;
    },
    document?: {
      storageKey: string;
      fileName: string;
      mimeType: string;
      size: number;
      sha256: string;
    },
  ) {
    return this.repository.transaction(
      async (t) => {
        const r = await t.intake.findUnique({
          where: { id: receiptId },
          include: { sourceOwner: true },
        });
        requireThat(r, "Receipt missing", "missing");
        await t.$queryRaw`SELECT id FROM "Intake" WHERE id=${receiptId}::uuid FOR UPDATE`;
        const fresh = await t.intake.findUniqueOrThrow({
          where: { id: receiptId },
        });
        if (["IMPORTED", "DUPLICATE", "IGNORED"].includes(fresh.status))
          return { status: fresh.status };
        const g = await t.jobGroup.findUnique({
          where: { id: jgId },
          include: { job: true },
        });
        requireThat(
          g &&
            g.active &&
            g.groupId === r.sourceGroupId &&
            r.sourceOwner.status === "ACTIVE" &&
            r.sourceOwner.groupId === g.groupId &&
            r.sourceOwner.role !== "ADMIN",
          "Invalid source assignment",
          "forbidden",
        );
        await t.$queryRaw`SELECT id FROM "Job" WHERE id=${g.jobId}::uuid FOR UPDATE`;
        const j = await t.job.findUniqueOrThrow({ where: { id: g.jobId } });
        requireThat(j.status === "OPEN", "JOB_NOT_OPEN", "conflict");
        const c = await t.candidate.upsert({
          where: { normalizedEmail: person.email.trim().toLowerCase() },
          create: {
            normalizedEmail: person.email.trim().toLowerCase(),
            fullName: person.fullName,
            phone: person.phone,
          },
          update: {},
        });
        let a = await t.application.findUnique({
          where: { candidateId_jobId: { candidateId: c.id, jobId: j.id } },
          include: { jobGroup: true },
        });
        const duplicate = !!a;
        if (a && a.jobGroup.groupId !== g.groupId) {
          await t.intake.update({
            where: { id: r.id },
            data: {
              status: "DUPLICATE",
              applicationId: a.id,
              selectedJobGroupId: g.id,
            },
          });
          return { status: "DUPLICATE", sameGroup: false };
        }
        if (!a) {
          requireThat(
            (await t.application.count({
              where: { jobGroupId: g.id, status: "HIRED" },
            })) < g.quota,
            "Quota filled",
            "conflict",
          );
          requireThat(document, "CV required");
          const initialStatus = "SCREENING";
          a = await t.application.create({
            data: {
              candidateId: c.id,
              jobId: j.id,
              jobGroupId: g.id,
              ownerId: r.sourceOwnerId,
              status: initialStatus,
              histories: {
                create: {
                  to: initialStatus,
                  actorId: r.sourceOwnerId,
                  reason:
                    r.source === "GMAIL"
                      ? "Duyệt hồ sơ ứng tuyển từ Gmail"
                      : "Duyệt hồ sơ ứng tuyển từ Google Forms",
                },
              },
            },
            include: { jobGroup: true },
          });
        }
        if (document) {
          await t.$queryRaw`SELECT id FROM "Application" WHERE id=${a.id}::uuid FOR UPDATE`;
          if (
            !(await t.document.findUnique({
              where: {
                applicationId_sha256: {
                  applicationId: a.id,
                  sha256: document.sha256,
                },
              },
            }))
          ) {
            const max = await t.document.aggregate({
              where: { applicationId: a.id },
              _max: { version: true },
            });
            await t.document.create({
              data: {
                ...document,
                applicationId: a.id,
                source: r.source,
                version: (max._max.version || 0) + 1,
              },
            });
          }
        }
        await t.intake.update({
          where: { id: r.id },
          data: {
            status: duplicate ? "DUPLICATE" : "IMPORTED",
            applicationId: a.id,
            selectedJobGroupId: g.id,
          },
        });
        return {
          status: duplicate ? "DUPLICATE" : "IMPORTED",
          sameGroup: true,
          applicationId: a.id,
        };
      },
      { isolationLevel: "Serializable" },
    );
  }
}

@Injectable()
export class ApplicationsService {
  constructor(
    private readonly repository: ApplicationsRepository,
    private readonly config?: SystemConfigService,
  ) {}

  async create(
    u: User,
    body: unknown,
    cv?: { originalname: string; buffer: Buffer },
  ) {
    const input = parse(
      z.object({
        jobGroupId: id,
        fullName: z.string().trim().min(1, "Nhập họ tên ứng viên.").max(200),
        email: z
          .string()
          .trim()
          .email("Nhập email hợp lệ.")
          .max(254)
          .toLowerCase(),
        phone: z.string().trim().max(40).optional(),
        source: z.enum(["ZALO", "FACEBOOK", "MANUAL"]),
        note: z.string().trim().max(2000).optional(),
        skills: z
          .string()
          .max(10_099)
          .transform((value) =>
            value
              .split(",")
              .map((skill) => skill.trim())
              .filter(Boolean),
          )
          .pipe(z.array(text.max(100)).max(100))
          .optional(),
        level: z.string().trim().max(100).optional(),
      }),
      body,
    );
    const allocation = await assigned(this.repository, u, input.jobGroupId);
    requireThat(
      allocation.job.status === "OPEN",
      "Vị trí tuyển dụng đã đóng.",
      "conflict",
    );
    const intakeId = randomUUID();
    const config = cv ? await this.config?.snapshot() : undefined;
    const document =
      cv && (await storeCv(cv.originalname, cv.buffer, config));
    try {
      return await this.repository.transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Job" WHERE id=${allocation.jobId}::uuid FOR UPDATE`;
        const group = await assigned(tx, u, input.jobGroupId);
        requireThat(
          group.job.status === "OPEN",
          "Vị trí tuyển dụng đã đóng.",
          "conflict",
        );
        const candidate = await tx.candidate.upsert({
          where: { normalizedEmail: input.email },
          create: {
            fullName: input.fullName,
            normalizedEmail: input.email,
            phone: input.phone || undefined,
          },
          update: {},
        });
        requireThat(
          !(await tx.application.findUnique({
            where: {
              candidateId_jobId: {
                candidateId: candidate.id,
                jobId: group.jobId,
              },
            },
            select: { id: true },
          })),
          "Email này đã có hồ sơ ứng tuyển cho vị trí đã chọn.",
          "conflict",
        );
        requireThat(
          (await tx.application.count({
            where: { jobGroupId: group.id, status: "HIRED" },
          })) < group.quota,
          "Nhóm đã tuyển đủ chỉ tiêu cho vị trí này.",
          "conflict",
        );
        return tx.application.create({
          data: {
            candidateId: candidate.id,
            jobId: group.jobId,
            jobGroupId: group.id,
            ownerId: u.id,
            status: "SCREENING",
            skills: input.skills,
            level: input.level || undefined,
            histories: {
              create: {
                to: "SCREENING",
                actorId: u.id,
                reason: "Tạo hồ sơ ứng tuyển thủ công",
              },
            },
            intakes: {
              create: {
                id: intakeId,
                source: input.source,
                sourceKey: `manual:${intakeId}`,
                externalRef: intakeId,
                sourceOwnerId: u.id,
                sourceGroupId: group.groupId,
                selectedJobGroupId: group.id,
                status: "IMPORTED",
                payload: input.note ? { manualNote: input.note } : undefined,
              },
            },
            documents: document
              ? {
                  create: { ...document, source: input.source, version: 1 },
                }
              : undefined,
          },
          select: { id: true },
        });
      });
    } catch (error) {
      if (document) {
        await removeCv(document.storageKey, config).catch(() => {
          Logger.warn(
            `Không thể dọn tệp CV ${document.storageKey}`,
            ApplicationsService.name,
          );
        });
      }
      throw error;
    }
  }

  async list(u: User, q: any) {
    const p = page(q);
    requireThat(u.role === "ADMIN" || u.groupId, "Group required", "forbidden");
    const { includeTotal, status, sort, ...filters } = parse(listFilters, q);
    const now = new Date();
    const where: Prisma.ApplicationWhereInput = {
      AND: [applicationWhere(u, filters, now), status ? { status } : {}],
    };
    const rows = this.repository.application
      .findMany({
        where,
        include: {
          candidate: true,
          job: true,
          owner: { select: { id: true, fullName: true } },
          intakes: { select: { source: true }, orderBy: { createdAt: "asc" }, take: 1 },
        },
        skip: (p.page - 1) * p.limit,
        take: p.limit,
        orderBy: listOrder(sort),
      })
      .then((found) => enrichApplications(this.repository, found, now));
    if (includeTotal !== "true") return rows;
    const [data, total] = await Promise.all([
      rows,
      this.repository.application.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
  }

  /** Counts for the status tabs and quick filters, using the same filters as the list but every status. */
  async summary(u: User, q: any) {
    requireThat(u.role === "ADMIN" || u.groupId, "Group required", "forbidden");
    const { status: _status, includeTotal: _total, sort: _sort, stale: _stale, ownerId: _owner, ...filters } = parse(listFilters, q);
    const now = new Date();
    const base = applicationWhere(u, filters, now);
    const [statuses, mine, stale] = await Promise.all([
      this.repository.application.groupBy({ by: ["status"], where: base, _count: { _all: true } }),
      this.repository.application.count({ where: { AND: [base, { ownerId: u.id }] } }),
      this.repository.application.count({ where: applicationWhere(u, { ...filters, stale: "true" }, now) }),
    ]);
    return {
      statuses: Object.fromEntries(statuses.map((row) => [row.status, row._count._all])),
      total: statuses.reduce((sum, row) => sum + row._count._all, 0),
      mine,
      stale,
      staleDays: STALE_DAYS,
    };
  }

  async detail(
    u: User,

    a: string,
  ) {
    parse(id, a);
    await appAccess(this.repository, u, a);
    const application = await this.repository.application.findUnique({
      where: { id: a },
      include: {
        candidate: true,
        job: true,
        talent: { select: { id: true, expiresAt: true, revokedAt: true } },
        jobGroup: { select: { group: { select: {
          driveBackupEnabledAt: true, driveBackupFolderId: true,
        } } } },
        documents: {
          select: {
            id: true,
            fileName: true,
            size: true,
            version: true,
            mimeType: true,
            createdAt: true,
            storageKey: true,
            driveBackupCompletedAt: true,
            driveBackupDestinationId: true,
            driveBackupError: true,
          },
        },
        interviews: {
          select: {
            id: true,
            startAt: true,
            status: true,
            attendees: {
              where: { type: "INTERVIEWER", feedback: { isNot: null } },
              select: {
                id: true,
                email: true,
                feedback: {
                  select: {
                    recommendation: true,
                    technical: true,
                    communication: true,
                    problemSolving: true,
                    strengths: true,
                    weaknesses: true,
                  },
                },
              },
              orderBy: { email: "asc" },
            },
          },
          orderBy: { startAt: "desc" },
        },
        owner: { select: { id: true, fullName: true } },
        histories: {
          include: { actor: { select: { id: true, fullName: true } } },
          orderBy: { createdAt: "asc" },
        },
        proposals: {
          include: {
            proposer: { select: { id: true, fullName: true } },
            reviewer: { select: { id: true, fullName: true } },
          },
          orderBy: { createdAt: "desc" },
        },
        intakes: {
          where: { sourceGroupId: u.role === "ADMIN" ? undefined : u.groupId! },
          select: {
            id: true,
            source: true,
            status: true,
            createdAt: true,
            payload: true,
          },
          orderBy: { createdAt: "desc" },
        },
      },
    });
    if (!application) return null;
    const [schedule, emails] = await Promise.all([
      this.repository.interview.findMany({
        where: { applicationId: a },
        orderBy: { startAt: "desc" },
        select: {
          id: true,
          startAt: true,
          endAt: true,
          mode: true,
          location: true,
          meetLink: true,
          status: true,
          coordinator: { select: { id: true, fullName: true } },
          attendees: {
            select: { id: true, email: true, type: true, response: true, feedback: { select: { id: true } } },
            orderBy: { email: "asc" },
          },
        },
      }),
      // Mail stays private to the mailbox owner: only messages from the caller's own Google account.
      this.repository.emailMessage.findMany({
        where: { applicationId: a, googleAccount: { userId: u.id } },
        orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
        take: 50,
        select: { id: true, subject: true, sender: true, recipients: true, direction: true, receivedAt: true, body: true },
      }),
    ]);
    const phone = application.candidate.phone;
    const sharedPhone = phone
      ? (await this.repository.candidate.count({
          where: {
            phone, id: { not: application.candidateId },
            ...(u.role === "ADMIN" ? {} : { applications: { some: {
              jobGroup: { groupId: u.groupId! },
              ...(u.role === "RECRUITER" ? { ownerId: u.id } : {}),
            } } }),
          },
        })) > 0
      : false;
    const intakes = application.intakes.map(({ payload, ...intake }) => {
      const answers =
        payload && typeof payload === "object" && !Array.isArray(payload)
          ? payload.customAnswers
          : null;
      return {
        ...intake,
        customAnswers: Array.isArray(answers) ? answers : [],
        manualNote:
          payload &&
          typeof payload === "object" &&
          !Array.isArray(payload) &&
          typeof payload.manualNote === "string"
            ? payload.manualNote
            : undefined,
      };
    });
    const { documents, jobGroup, ...details } = application;
    const backup = jobGroup?.group;
    return { ...details, intakes, sharedPhone,
      schedule: schedule.map((interview) => ({
        ...interview,
        attendees: interview.attendees.map(({ feedback, ...attendee }) => ({ ...attendee, submitted: Boolean(feedback) })),
      })),
      emails: emails.map(({ body, ...message }) => ({
        ...message,
        snippet: (body ?? "").replace(/\s+/g, " ").trim().slice(0, 200),
      })),
      documents: documents.map(({
      storageKey, createdAt, driveBackupCompletedAt, driveBackupDestinationId, driveBackupError, ...document
    }) => {
      const eligible = backup?.driveBackupFolderId && backup.driveBackupEnabledAt &&
        createdAt >= backup.driveBackupEnabledAt && !storageKey.startsWith("demo-metadata-only/");
      return {
        ...document,
        driveBackup: driveBackupCompletedAt
          ? { status: "completed", completedAt: driveBackupCompletedAt }
          : eligible ? {
            status: driveBackupError && (!driveBackupDestinationId || driveBackupDestinationId === backup.driveBackupFolderId)
              ? "failed" : "pending",
            reason: driveBackupError && (!driveBackupDestinationId || driveBackupDestinationId === backup.driveBackupFolderId)
              ? driveBackupError : undefined,
          } : { status: "excluded" },
      };
    }) };
  }

  async profile(
    u: User,

    a: string,

    b: any,
  ) {
    await appAccess(this.repository, u, a, true);
    const { phone, ...profile } = parse(
      z.object({
        skills: z.array(text.max(100)).max(100).optional(),
        level: text.max(100).nullable().optional(),
        phone: z.string().trim().max(50).optional(),
      }),
      b,
    );
    return this.repository.application.update({
      where: { id: a },
      data: {
        ...profile,
        ...(phone === undefined
          ? {}
          : { candidate: { update: { phone: phone || null } } }),
      },
    });
  }

  async owner(
    u: User,

    a: string,

    b: any,
  ) {
    const v = parse(z.object({ recruiterId: id }), b);
    const app = await appAccess(this.repository, u, a, true);
    return this.repository.transaction(
      async (t) => {
        const m = await t.user.findUnique({ where: { id: v.recruiterId } });
        requireThat(
          m &&
            m.groupId === app.jobGroup.groupId &&
            m.status === "ACTIVE" &&
            m.role !== "ADMIN" &&
            (await t.jobGroup.findFirst({
              where: {
                id: app.jobGroupId,
                groupId: app.jobGroup.groupId,
                active: true,
              },
              select: { id: true },
            })),
          "Invalid owner",
          "forbidden",
        );
        return t.application.update({
          where: { id: a },
          data: { ownerId: m.id },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }

  async addNote(actor: User, applicationId: string, body: unknown) {
    const { note } = parse(z.object({ note: text.max(2000) }), body);
    await appAccess(this.repository, actor, applicationId, true);
    return this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Application" WHERE id=${applicationId}::uuid FOR UPDATE`;
      const application = await tx.application.findUniqueOrThrow({
        where: { id: applicationId },
      });
      requireThat(
        actor.role === "HR_LEAD" || application.ownerId === actor.id,
        "Owner required",
        "forbidden",
      );
      return tx.statusHistory.create({
        data: {
          applicationId,
          actorId: actor.id,
          from: application.status,
          to: application.status,
          reason: note,
        },
      });
    });
  }

  async transition(
    u: User,

    a: string,

    b: any,
  ) {
    const v = parse(
      z.object({ to: z.nativeEnum(AppStatus), reason: text.optional() }),
      b,
    );
    const app = await appAccess(this.repository, u, a, true);
    return this.repository.transaction(async (t) => {
      await t.$queryRaw`SELECT id FROM "Job" WHERE id=${app.jobId}::uuid FOR UPDATE`;
      await t.$queryRaw`SELECT id FROM "Application" WHERE id=${a}::uuid FOR UPDATE`;
      const x = await t.application.findUniqueOrThrow({
        where: { id: a },
        include: { jobGroup: true },
      });
      requireThat(
        u.role === "HR_LEAD" || x.ownerId === u.id,
        "Owner required",
        "forbidden",
      );
      requireThat(
        next[x.status]?.includes(v.to),
        "Invalid transition",
        "conflict",
      );
      requireThat(v.to !== "OFFER", "Use decision proposal");
      if (v.to === "HIRED") {
        requireThat(
          u.role === "HR_LEAD",
          "Chỉ trưởng nhóm tuyển dụng có thể chuyển hồ sơ sang Đã tuyển.",
          "forbidden",
        );
        requireThat(
          (await t.application.count({
            where: { jobGroupId: x.jobGroupId, status: "HIRED" },
          })) < x.jobGroup.quota,
          "Quota reached",
          "conflict",
        );
      }
      if (v.to === "EVALUATION")
        requireThat(
          (await t.interview.count({
            where: { applicationId: a, status: "COMPLETED" },
          })) > 0,
          "Complete interview first",
        );
      return t.application.update({
        where: { id: a },
        data: {
          status: v.to,
          histories: {
            create: {
              actorId: u.id,
              from: x.status,
              to: v.to,
              reason: v.reason,
            },
          },
        },
      });
    });
  }

  async proposal(
    u: User,

    a: string,

    b: any,
  ) {
    const x = await appAccess(this.repository, u, a, true);
    const v = parse(
      z.object({
        proposedStatus: z.literal("OFFER"),
        reason: text.optional().transform((note) => note ?? ""),
      }),
      b,
    );
    requireThat(
      next[x.status]?.includes(v.proposedStatus),
      "Invalid proposal",
      "conflict",
    );
    return this.repository.decisionProposal.create({
      data: { ...v, applicationId: a, proposerId: u.id },
    });
  }

  async review(
    u: User,

    pid: string,

    b: any,
  ) {
    const v = parse(
      z.object({
        approve: z.boolean(),
        reason: text,
        consentEvidence: text.optional(),
      }),
      b,
    );
    const p = await this.repository.decisionProposal.findUniqueOrThrow({
      where: { id: pid },
    });
    await appAccess(this.repository, u, p.applicationId, true);
    return this.repository.transaction(async (t) => {
      await t.$queryRaw`SELECT id FROM "Application" WHERE id=${p.applicationId}::uuid FOR UPDATE`;
      const a = await t.application.findUniqueOrThrow({
        where: { id: p.applicationId },
      });
      requireThat(
        next[a.status]?.includes(p.proposedStatus),
        "Invalid proposal",
        "conflict",
      );
      const changed = await t.decisionProposal.updateMany({
        where: { id: pid, status: "PENDING" },
        data: {
          status: v.approve ? "APPROVED" : "DECLINED",
          reviewerId: u.id,
          reviewedAt: new Date(),
        },
      });
      requireThat(changed.count === 1, "Already reviewed", "conflict");
      if (v.approve) {
        await t.application.update({
          where: { id: a.id },
          data: {
            status: p.proposedStatus,
            histories: {
              create: {
                from: a.status,
                to: p.proposedStatus,
                actorId: u.id,
                reason: v.reason,
              },
            },
          },
        });
        if (
          p.proposedStatus === "REJECTED" &&
          p.potential &&
          v.consentEvidence
        ) {
          await t.talentEntry.create({
            data: {
              applicationId: a.id,
              consentEvidence: v.consentEvidence,
              expiresAt: addVietnamCalendarMonths(new Date(), 2),
            },
          });
        }
      }
      return { approved: v.approve };
    });
  }
}
