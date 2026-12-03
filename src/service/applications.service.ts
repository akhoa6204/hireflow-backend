import { Injectable } from "@nestjs/common";
import { User, AppStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { parse, id, text, page, requireThat, appAccess } from "../common/core";

import { ApplicationsRepository } from "../repo/applications.repository";
import { addVietnamCalendarMonths } from "../common/retention";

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
  constructor(private readonly repository: ApplicationsRepository) {}

  async list(
    u: User,

    q: any,
  ) {
    const p = page(q);
    requireThat(u.role !== "ADMIN" && u.groupId, "Group required", "forbidden");
    const { search, includeTotal, ...filters } = parse(
      z.object({
        jobId: id.optional(),
        ownerId: id.optional(),
        status: z.nativeEnum(AppStatus).optional(),
        search: z.string().trim().min(1).max(120).optional(),
        includeTotal: z.enum(["true", "false"]).optional(),
      }),
      q,
    );
    const where: Prisma.ApplicationWhereInput = {
      ...filters,
      jobGroup: { groupId: u.groupId },
      ...(search
        ? {
            candidate: {
              OR: [
                { fullName: { contains: search, mode: "insensitive" } },
                { normalizedEmail: { contains: search, mode: "insensitive" } },
              ],
            },
          }
        : {}),
    };
    const rows = this.repository.application.findMany({
      where,
      include: {
        candidate: true,
        job: true,
        owner: { select: { id: true, fullName: true } },
      },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (includeTotal !== "true") return rows;
    const [data, total] = await Promise.all([
      rows,
      this.repository.application.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
  }

  async detail(
    u: User,

    a: string,
  ) {
    await appAccess(this.repository, u, a);
    const application = await this.repository.application.findUnique({
      where: { id: a },
      include: {
        candidate: true,
        job: true,
        documents: {
          select: {
            id: true,
            fileName: true,
            size: true,
            version: true,
            mimeType: true,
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
        histories: true,
        proposals: true,
        intakes: {
          where: { sourceGroupId: u.groupId! },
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
    const phone = application.candidate.phone;
    const sharedPhone = phone
      ? (await this.repository.candidate.count({
          where: { phone, id: { not: application.candidateId } },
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
      };
    });
    return { ...application, intakes, sharedPhone };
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
        level: text.max(100).optional(),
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
      requireThat(
        !["OFFER", "REJECTED"].includes(v.to),
        "Use decision proposal",
      );
      if (v.to === "HIRED") {
        requireThat(
          u.role === "HR_LEAD" && v.reason,
          "Lead and offer acceptance evidence required",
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
      if (v.to === "WITHDRAWN") requireThat(v.reason, "Reason required");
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
        proposedStatus: z.enum(["OFFER", "REJECTED"]),
        reason: text,
        potential: z.boolean().optional(),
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
