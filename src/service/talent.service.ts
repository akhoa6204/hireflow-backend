import { Prisma, User } from "@prisma/client";
import {
  requireThat,
  appAccess,
  assigned,
  id,
  page,
  parse,
  text,
} from "../common/core";
import { z } from "zod";
import { Injectable } from "@nestjs/common";
import { addVietnamCalendarMonths } from "../common/retention";
import { averageDays, cumulativeFunnel } from "../common/dashboard-period";
import { TalentRepository } from "../repo/talent.repository";

const REPORT_FUNNEL_LIMIT = 5000;
const activeReportStatuses = ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"];

@Injectable()
export class TalentService {
  constructor(private readonly repository: TalentRepository) {}

  async add(actor: User, applicationId: string, body: unknown) {
    parse(id, applicationId);
    const { consentEvidence } = parse(
      z.object({ consentEvidence: text.max(2000).optional() }),
      body,
    );
    return this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Application" WHERE id=${applicationId}::uuid FOR UPDATE`;
      const application = await appAccess(tx, actor, applicationId, true);
      requireThat(
        application.status === "REJECTED",
        "Chỉ có thể lưu hồ sơ đã từ chối.",
        "conflict",
      );

      const now = new Date();
      const existing = await tx.talentEntry.findUnique({
        where: { applicationId },
      });
      if (existing && !existing.revokedAt && existing.expiresAt > now) {
        return { id: existing.id, expiresAt: existing.expiresAt };
      }

      const expiresAt = addVietnamCalendarMonths(now, 2);
      return tx.talentEntry.upsert({
        where: { applicationId },
        create: {
          applicationId,
          consentEvidence: consentEvidence ?? "",
          expiresAt,
        },
        update: {
          consentEvidence: consentEvidence ?? "",
          expiresAt,
          revokedAt: null,
        },
        select: { id: true, expiresAt: true },
      });
    });
  }

  async list(
    u: User,

    q: any,
  ) {
    requireThat(u.role !== "ADMIN" && u.groupId, "Group required", "forbidden");
    const p = page(q);
    const { jobId, skills, level, expiringSoon, includeTotal } = parse(
      z.object({
        jobId: id.optional(),
        skills: z.string().trim().min(1).max(200).optional(),
        level: z.string().trim().min(1).max(80).optional(),
        expiringSoon: z.enum(["true", "false"]).optional(),
        includeTotal: z.enum(["true", "false"]).optional(),
      }),
      q,
    );
    const target = jobId
      ? await this.repository.jobGroup.findFirst({
          where: {
            jobId,
            groupId: u.groupId,
            active: true,
            job: { status: "OPEN" },
          },
          include: { job: { select: { skills: true, level: true } } },
        })
      : null;
    requireThat(
      !jobId || target,
      "Open Job in your group not found",
      "missing",
    );
    const targetSkills = Array.isArray(target?.job.skills)
      ? target.job.skills.filter(
          (skill): skill is string => typeof skill === "string",
        )
      : [];
    const requestedSkills =
      skills
        ?.split(",")
        .map((skill) => skill.trim())
        .filter(Boolean) ?? [];
    const now = new Date();
    const skillMatches =
      requestedSkills.length || targetSkills.length
        ? await this.repository.findTalentApplicationIdsBySkills(
            u.groupId,
            requestedSkills,
            targetSkills,
            now,
          )
        : undefined;
    const where: Prisma.TalentEntryWhereInput = {
      revokedAt: null,
      expiresAt: {
        gt: now,
        ...(expiringSoon === "true"
          ? { lte: new Date(now.valueOf() + 7 * 86_400_000) }
          : {}),
      },
      application: {
        jobGroup: { groupId: u.groupId },
        ...(u.role === "RECRUITER" ? { ownerId: u.id } : {}),
        status: "REJECTED",
        ...(jobId ? { jobId: { not: jobId } } : {}),
        ...(level || target?.job.level
          ? {
              level: {
                equals: level || target!.job.level,
                mode: "insensitive",
              },
            }
          : {}),
        ...(skillMatches ? { id: { in: skillMatches } } : {}),
      },
    };
    const rows = this.repository.talentEntry.findMany({
      where,
      select: {
        id: true,
        expiresAt: true,
        application: {
          select: {
            id: true,
            skills: true,
            level: true,
            candidate: true,
            job: { select: { id: true, title: true } },
          },
        },
      },
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: [{ expiresAt: "asc" }, { id: "asc" }],
    });
    if (includeTotal !== "true") return rows;
    const [data, total] = await Promise.all([
      rows,
      this.repository.talentEntry.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
  }

  async reinvite(actor: User, entryId: string, body: unknown) {
    parse(id, entryId);
    const input = parse(
      z.object({ jobGroupId: id, consentEvidence: text.max(2000) }),
      body,
    );
    requireThat(
      actor.role !== "ADMIN" && actor.groupId,
      "Group required",
      "forbidden",
    );
    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "TalentEntry" WHERE id=${entryId}::uuid FOR UPDATE`;
        const entry = await tx.talentEntry.findFirst({
          where: {
            id: entryId,
            application: { jobGroup: { groupId: actor.groupId! }, ...(actor.role === "RECRUITER" ? { ownerId: actor.id } : {}) },
          },
          include: {
            application: {
              select: { candidateId: true, jobId: true, status: true },
            },
          },
        });
        requireThat(
          entry &&
            !entry.revokedAt &&
            entry.expiresAt > new Date() &&
            entry.application.status === "REJECTED",
          "Eligible talent entry not found",
          "missing",
        );
        const allocation = await assigned(tx, actor, input.jobGroupId);
        await tx.$queryRaw`SELECT id FROM "Job" WHERE id=${allocation.jobId}::uuid FOR UPDATE`;
        const job = await tx.job.findUniqueOrThrow({
          where: { id: allocation.jobId },
        });
        requireThat(
          job.status === "OPEN" && job.id !== entry.application.jobId,
          "Choose a different open Job",
          "conflict",
        );
        const existing = await tx.application.findUnique({
          where: {
            candidateId_jobId: {
              candidateId: entry.application.candidateId,
              jobId: job.id,
            },
          },
          include: { jobGroup: { select: { groupId: true } } },
        });
        const sourceKey = `reinvite:${entryId}:${job.id}`;
        if (existing) {
          await tx.intake.upsert({
            where: { sourceKey },
            update: {},
            create: {
              source: "TALENT_REINVITE",
              sourceKey,
              externalRef: entryId,
              sourceOwnerId: actor.id,
              sourceGroupId: allocation.groupId,
              selectedJobGroupId: allocation.id,
              applicationId: existing.id,
              status: "DUPLICATE",
              payload: { consentEvidence: input.consentEvidence },
            },
          });
          return existing.jobGroup.groupId === actor.groupId
            ? { status: "DUPLICATE", applicationId: existing.id }
            : { status: "DUPLICATE" };
        }
        requireThat(
          (await tx.application.count({
            where: { jobGroupId: allocation.id, status: "HIRED" },
          })) < allocation.quota,
          "Quota filled",
          "conflict",
        );
        const application = await tx.application.create({
          data: {
            candidateId: entry.application.candidateId,
            jobId: job.id,
            jobGroupId: allocation.id,
            ownerId: actor.id,
            histories: {
              create: {
                actorId: actor.id,
                to: "SCREENING",
                reason: "Consent-based Talent Pool reinvitation",
              },
            },
            intakes: {
              create: {
                source: "TALENT_REINVITE",
                sourceKey,
                externalRef: entryId,
                sourceOwnerId: actor.id,
                sourceGroupId: allocation.groupId,
                selectedJobGroupId: allocation.id,
                status: "IMPORTED",
                payload: { consentEvidence: input.consentEvidence },
              },
            },
          },
          select: { id: true },
        });
        return { status: "IMPORTED", applicationId: application.id };
      },
      { isolationLevel: "Serializable" },
    );
  }

  async revoke(
    u: User,

    tid: string,
  ) {
    parse(id, tid);
    requireThat(u.groupId, "Group required", "forbidden");
    const result = await this.repository.talentEntry.updateMany({
      where: {
        id: tid,
        revokedAt: null,
        expiresAt: { gt: new Date() },
        application: { status: "REJECTED", jobGroup: { groupId: u.groupId }, ...(u.role === "RECRUITER" ? { ownerId: u.id } : {}) },
      },
      data: { revokedAt: new Date() },
    });
    requireThat(
      result.count > 0,
      "Hồ sơ không còn trong danh sách tiềm năng của nhóm.",
      "missing",
    );
    return { id: tid };
  }

  async report(u: User, query: unknown) {
    requireThat(u.role !== "ADMIN" && u.groupId, "Group required", "forbidden");
    const { jobId, from, to } = parse(
      z.object({
        jobId: id.optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
      }),
      query,
    );
    requireThat(
      !from || !to || new Date(from) < new Date(to),
      "Invalid date range",
    );
    const createdAt =
      from || to
        ? {
            gte: from ? new Date(from) : undefined,
            lt: to ? new Date(to) : undefined,
          }
        : undefined;
    // Recruiters only see the applications they own; leads see the whole group.
    const mine = u.role === "RECRUITER";
    const where: Prisma.ApplicationWhereInput = {
      jobId,
      createdAt,
      jobGroup: { groupId: u.groupId },
      ...(mine ? { ownerId: u.id } : {}),
    };
    const [pipeline, owners, groups, sources, perJob, funnelRows, hires] =
      await Promise.all([
        this.repository.application.groupBy({
          by: ["status"],
          where,
          _count: { _all: true },
        }),
        this.repository.application.groupBy({
          by: ["ownerId", "status"],
          where,
          _count: { _all: true },
        }),
        this.repository.jobGroup.findMany({
          where: { groupId: u.groupId, active: true, jobId },
          select: {
            id: true,
            quota: true,
            job: { select: { id: true, title: true, code: true, status: true } },
            _count: {
              select: {
                applications: {
                  where: { status: "HIRED", ...(mine ? { ownerId: u.id } : {}) },
                },
              },
            },
          },
        }),
        this.repository.intake.groupBy({
          by: ["source"],
          where: {
            status: "IMPORTED",
            sourceGroupId: u.groupId,
            application: where,
          },
          _count: { _all: true },
        }),
        this.repository.application.groupBy({
          by: ["jobGroupId", "status"],
          where,
          _count: { _all: true },
        }),
        this.repository.application.findMany({
          where,
          take: REPORT_FUNNEL_LIMIT,
          select: { status: true, histories: { select: { to: true } } },
        }),
        this.repository.statusHistory.findMany({
          where: { to: "HIRED", application: where },
          select: {
            createdAt: true,
            application: {
              select: {
                createdAt: true,
                intakes: {
                  select: { source: true },
                  orderBy: { createdAt: "asc" },
                  take: 1,
                },
              },
            },
          },
        }),
      ]);
    const ownerIds = [...new Set(owners.map((owner) => owner.ownerId))];
    const people = ownerIds.length
      ? await this.repository.user.findMany({
          where: { id: { in: ownerIds } },
          select: { id: true, fullName: true },
        })
      : [];
    const names = new Map(people.map((person) => [person.id, person.fullName]));
    const count = (status?: string) =>
      pipeline
        .filter((row) => !status || row.status === status)
        .reduce((sum, row) => sum + row._count._all, 0);
    const hiredBySource = new Map<string, number>();
    for (const hire of hires) {
      const source = hire.application.intakes[0]?.source ?? "MANUAL";
      hiredBySource.set(source, (hiredBySource.get(source) ?? 0) + 1);
    }
    return {
      scope: mine ? "mine" : "group",
      totals: {
        applications: count(),
        active: activeReportStatuses.reduce((sum, status) => sum + count(status), 0),
        hired: count("HIRED"),
        rejected: count("REJECTED") + count("WITHDRAWN"),
      },
      timeToHire: {
        avgDays: averageDays(
          hires.map((hire) => ({ from: hire.application.createdAt, to: hire.createdAt })),
        ),
        hires: hires.length,
      },
      funnel: cumulativeFunnel(
        funnelRows.map((row) => ({
          status: row.status,
          history: row.histories.map((item) => item.to),
        })),
      ),
      hiredBySource: [...hiredBySource]
        .map(([source, total]) => ({ source, count: total }))
        .sort((a, b) => b.count - a.count),
      jobs: groups.map((group) => {
        const rows = perJob.filter((row) => row.jobGroupId === group.id);
        const total = rows.reduce((sum, row) => sum + row._count._all, 0);
        const hired = rows
          .filter((row) => row.status === "HIRED")
          .reduce((sum, row) => sum + row._count._all, 0);
        return {
          jobGroupId: group.id,
          job: group.job,
          quota: group.quota,
          applications: total,
          hired,
          hiredAllTime: group._count.applications,
        };
      }),
      pipeline,
      owners: owners.map((owner) => ({
        ...owner,
        ownerName: names.get(owner.ownerId) ?? null,
      })),
      groups,
      sources,
    };
  }
}
