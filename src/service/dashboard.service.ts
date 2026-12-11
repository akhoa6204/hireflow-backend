import { Injectable } from "@nestjs/common";
import { AppStatus, Prisma, User } from "@prisma/client";
import { z } from "zod";
import { parse, requireThat } from "../common/core";
import {
  averageDays,
  cumulativeFunnel,
  periodWindow,
  vietnamDayStart,
} from "../common/dashboard-period";
import { DashboardRepository } from "../repo/dashboard.repository";
import { integrationReady, SystemConfigService } from "./system-config.service";

const DAY = 24 * 60 * 60 * 1000;
const activeStatuses: AppStatus[] = ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"];
const LIST_LIMIT = 5;
const FUNNEL_LIMIT = 5000;

const querySchema = z.object({
  period: z.enum(["week", "month", "quarter"]).default("week"),
});

@Injectable()
export class DashboardService {
  constructor(
    private readonly repository: DashboardRepository,
    private readonly config: SystemConfigService,
  ) {}

  summary(actor: User, query: unknown = {}, now = new Date()) {
    const { period } = parse(querySchema, query);
    if (actor.role === "ADMIN") return this.admin(now);
    requireThat(actor.groupId, "Group required", "forbidden");
    return this.recruitment(actor, period, now);
  }

  private async recruitment(actor: User, period: "week" | "month" | "quarter", now: Date) {
    const groupId = actor.groupId!;
    const recruiter = actor.role === "RECRUITER";
    const window = periodWindow(period, now);
    const today = vietnamDayStart(now);
    const tomorrow = new Date(today.valueOf() + DAY);

    const applications: Prisma.ApplicationWhereInput = {
      jobGroup: { groupId },
      ...(recruiter ? { ownerId: actor.id } : {}),
    };
    const interviews: Prisma.InterviewWhereInput = {
      application: { jobGroup: { groupId } },
      ...(recruiter
        ? { OR: [{ application: { ownerId: actor.id } }, { coordinatorId: actor.id }] }
        : {}),
    };
    const jobGroups: Prisma.JobGroupWhereInput = {
      groupId,
      active: true,
      job: { status: { in: ["OPEN", "ON_HOLD"] } },
      ...(recruiter
        ? {
            OR: [
              { assignments: { some: { userId: actor.id, active: true } } },
              { applications: { some: { ownerId: actor.id, status: { in: activeStatuses } } } },
            ],
          }
        : {}),
    };
    const proposals: Prisma.DecisionProposalWhereInput = {
      status: "PENDING",
      application: applications,
      ...(recruiter ? { proposerId: actor.id } : {}),
    };
    const missingFeedback: Prisma.InterviewWhereInput = {
      AND: [interviews],
      status: { in: ["SCHEDULED", "COMPLETED"] },
      endAt: { lt: now, gte: new Date(now.valueOf() - 30 * DAY) },
      attendees: { some: { type: "INTERVIEWER", feedback: { is: null } } },
    };
    const unconfirmed: Prisma.InterviewWhereInput = {
      AND: [interviews],
      status: { in: ["PENDING", "SCHEDULED"] },
      startAt: { gte: now, lt: new Date(now.valueOf() + 2 * DAY) },
      attendees: { some: { type: "CANDIDATE", response: "NEEDS_ACTION" } },
    };
    const intakes: Prisma.IntakeWhereInput = {
      status: "PENDING_REVIEW",
      ...(recruiter ? { sourceOwnerId: actor.id } : { sourceGroupId: groupId }),
    };
    const scheduled: Prisma.InterviewWhereInput = {
      AND: [interviews],
      status: { in: ["PENDING", "SCHEDULED", "COMPLETED"] },
    };
    const interviewCard = {
      id: true,
      startAt: true,
      endAt: true,
      mode: true,
      meetLink: true,
      location: true,
      status: true,
      application: {
        select: {
          id: true,
          candidate: { select: { fullName: true } },
          job: { select: { title: true, code: true } },
        },
      },
      attendees: { select: { email: true, type: true, response: true } },
    } satisfies Prisma.InterviewSelect;

    const [
      jobs,
      activeApplications,
      newApplications,
      previousApplications,
      screeningNew,
      interviewsInPeriod,
      interviewsToday,
      pendingProposals,
      proposalList,
      missingFeedbackCount,
      missingFeedbackList,
      unconfirmedCount,
      unconfirmedList,
      pendingIntakes,
      schedule,
      funnelRows,
      hires,
    ] = await Promise.all([
      this.repository.jobGroup.findMany({
        where: jobGroups,
        select: {
          id: true,
          quota: true,
          job: {
            select: { id: true, code: true, title: true, status: true, deadline: true, createdAt: true },
          },
        },
        orderBy: { job: { createdAt: "asc" } },
      }),
      this.repository.application.count({ where: { ...applications, status: { in: activeStatuses } } }),
      this.repository.application.count({ where: { ...applications, createdAt: { gte: window.from, lt: window.to } } }),
      this.repository.application.count({
        where: { ...applications, createdAt: { gte: window.previousFrom, lt: window.from } },
      }),
      this.repository.application.count({
        where: { ...applications, status: "SCREENING", createdAt: { gte: new Date(now.valueOf() - 7 * DAY) } },
      }),
      this.repository.interview.count({ where: { ...scheduled, startAt: { gte: window.from, lt: window.to } } }),
      this.repository.interview.count({ where: { ...scheduled, startAt: { gte: today, lt: tomorrow } } }),
      this.repository.decisionProposal.count({ where: proposals }),
      this.repository.decisionProposal.findMany({
        where: proposals,
        orderBy: { createdAt: "asc" },
        take: LIST_LIMIT,
        select: {
          id: true,
          proposedStatus: true,
          createdAt: true,
          proposer: { select: { fullName: true } },
          application: {
            select: { id: true, candidate: { select: { fullName: true } }, job: { select: { title: true, code: true } } },
          },
        },
      }),
      this.repository.interview.count({ where: missingFeedback }),
      this.repository.interview.findMany({
        where: missingFeedback,
        orderBy: { endAt: "asc" },
        take: LIST_LIMIT,
        select: interviewCard,
      }),
      this.repository.interview.count({ where: unconfirmed }),
      this.repository.interview.findMany({
        where: unconfirmed,
        orderBy: { startAt: "asc" },
        take: LIST_LIMIT,
        select: interviewCard,
      }),
      this.repository.intake.count({ where: intakes }),
      this.repository.interview.findMany({
        where: { ...scheduled, startAt: { gte: today } },
        orderBy: { startAt: "asc" },
        take: 6,
        select: interviewCard,
      }),
      this.repository.application.findMany({
        where: { ...applications, createdAt: { gte: window.from, lt: window.to } },
        take: FUNNEL_LIMIT,
        select: { status: true, histories: { select: { to: true } } },
      }),
      this.repository.statusHistory.findMany({
        where: { to: "HIRED", createdAt: { gte: new Date(now.valueOf() - 90 * DAY) }, application: applications },
        select: { createdAt: true, application: { select: { createdAt: true } } },
      }),
    ]);

    const jobIds = jobs.map((row) => row.id);
    const counts = jobIds.length
      ? await this.repository.application.groupBy({
          by: ["jobGroupId", "status"],
          where: { ...applications, jobGroupId: { in: jobIds } },
          _count: { _all: true },
        })
      : [];
    const jobRows = jobs.map((row) => {
      const stages = Object.fromEntries(
        counts
          .filter((count) => count.jobGroupId === row.id)
          .map((count) => [count.status, count._count._all]),
      ) as Partial<Record<AppStatus, number>>;
      return {
        jobGroupId: row.id,
        ...row.job,
        quota: row.quota,
        hired: stages.HIRED ?? 0,
        stages,
      };
    });

    const names = await this.attendeeNames([...schedule, ...unconfirmedList, ...missingFeedbackList]);
    const card = (row: (typeof schedule)[number]) => ({
      ...row,
      attendees: row.attendees.map((attendee) => ({ ...attendee, name: names.get(attendee.email.toLowerCase()) ?? null })),
    });

    const openJobs = jobRows.filter((row) => row.status === "OPEN");
    const quota = openJobs.reduce((sum, row) => sum + row.quota, 0);
    const hired = openJobs.reduce((sum, row) => sum + row.hired, 0);
    const soon = new Date(now.valueOf() + 14 * DAY);

    return {
      role: actor.role as "HR_LEAD" | "RECRUITER",
      period,
      window: { from: window.from, to: window.to },
      kpis: {
        openJobs: openJobs.length,
        jobsNearDeadline: openJobs.filter((row) => row.deadline && row.deadline >= now && row.deadline < soon).length,
        quota,
        hired,
        activeApplications,
        newApplications,
        previousApplications,
        interviewsInPeriod,
        interviewsToday,
        unconfirmedInterviews: unconfirmedCount,
        pendingProposals,
        avgTimeToHireDays: averageDays(
          hires.map((row) => ({ from: row.application.createdAt, to: row.createdAt })),
        ),
      },
      tasks: {
        screeningNew,
        missingFeedback: { count: missingFeedbackCount, items: missingFeedbackList.map(card) },
        pendingProposals: { count: pendingProposals, items: proposalList },
        unconfirmedInterviews: { count: unconfirmedCount, items: unconfirmedList.map(card) },
        pendingIntakes,
      },
      funnel: cumulativeFunnel(
        funnelRows.map((row) => ({ status: row.status, history: row.histories.map((item) => item.to) })),
      ),
      jobs: jobRows,
      schedule: schedule.map(card),
    };
  }

  private async attendeeNames(rows: { attendees: { email: string; type: string }[] }[]) {
    const emails = [
      ...new Set(
        rows.flatMap((row) =>
          row.attendees.filter((attendee) => attendee.type !== "CANDIDATE").map((attendee) => attendee.email.toLowerCase()),
        ),
      ),
    ];
    if (!emails.length) return new Map<string, string>();
    const users = await this.repository.user.findMany({
      where: { email: { in: emails, mode: "insensitive" } },
      select: { email: true, fullName: true },
    });
    return new Map(users.map((user) => [user.email.toLowerCase(), user.fullName]));
  }

  private async admin(now: Date) {
    const staleBefore = new Date(now.valueOf() - 3 * DAY);
    const [statuses, roles, groups, openJobs, activeApplications, newApplications, staleInvites, perJobGroup, orphaned, values] =
      await Promise.all([
        this.repository.user.groupBy({ by: ["status"], _count: { _all: true } }),
        this.repository.user.groupBy({ by: ["role"], where: { status: { not: "DEACTIVATED" } }, _count: { _all: true } }),
        this.repository.group.findMany({
          orderBy: { name: "asc" },
          select: {
            id: true,
            name: true,
            driveBackupEnabledAt: true,
            driveBackupFolderId: true,
            leadTransition: true,
            users: {
              where: { status: { not: "DEACTIVATED" } },
              select: { id: true, fullName: true, role: true, status: true },
            },
            jobGroups: { where: { active: true }, select: { id: true, job: { select: { status: true } } } },
          },
        }),
        this.repository.job.count({ where: { status: "OPEN" } }),
        this.repository.application.count({ where: { status: { in: activeStatuses } } }),
        this.repository.application.count({ where: { createdAt: { gte: new Date(now.valueOf() - 7 * DAY) } } }),
        this.repository.user.findMany({
          where: { status: "INVITED", createdAt: { lt: staleBefore } },
          select: { id: true, fullName: true, createdAt: true },
          orderBy: { createdAt: "asc" },
        }),
        this.repository.application.groupBy({
          by: ["jobGroupId"],
          where: { status: { in: activeStatuses } },
          _count: { _all: true },
        }),
        this.repository.application.groupBy({
          by: ["ownerId"],
          where: { status: { in: activeStatuses }, owner: { status: "DEACTIVATED" } },
          _count: { _all: true },
        }),
        this.config.snapshot(),
      ]);

    const applicationsByJobGroup = new Map(perJobGroup.map((row) => [row.jobGroupId, row._count._all]));
    const groupRows = groups.map((group) => {
      const lead = group.users.find((user) => user.role === "HR_LEAD" && user.status === "ACTIVE") ?? null;
      return {
        id: group.id,
        name: group.name,
        lead: lead && { id: lead.id, fullName: lead.fullName },
        members: group.users.length,
        openJobs: group.jobGroups.filter((row) => row.job.status === "OPEN").length,
        activeApplications: group.jobGroups.reduce((sum, row) => sum + (applicationsByJobGroup.get(row.id) ?? 0), 0),
        driveBackup: Boolean(group.driveBackupEnabledAt) && Boolean(group.driveBackupFolderId),
        leadTransitionPending: Boolean(group.leadTransition),
      };
    });

    const ownerIds = orphaned.map((row) => row.ownerId);
    const owners = ownerIds.length
      ? await this.repository.user.findMany({ where: { id: { in: ownerIds } }, select: { id: true, fullName: true } })
      : [];
    const ownerNames = new Map(owners.map((owner) => [owner.id, owner.fullName]));
    const integration = (key: "google" | "smtp" | "cloudinary", enabled: unknown) => ({
      enabled: Boolean(enabled),
      configured: integrationReady(key, values),
    });

    return {
      role: "ADMIN" as const,
      accounts: { statuses, roles },
      kpis: {
        activeAccounts: statuses.find((row) => row.status === "ACTIVE")?._count._all ?? 0,
        invitedAccounts: statuses.find((row) => row.status === "INVITED")?._count._all ?? 0,
        groups: groupRows.length,
        groupsWithoutLead: groupRows.filter((group) => !group.lead).length,
        openJobs,
        activeApplications,
        newApplications,
      },
      integrations: {
        google: integration("google", values.GOOGLE_ENABLED),
        smtp: integration("smtp", values.SMTP_ENABLED),
        cloudinary: integration("cloudinary", values.CLOUDINARY_ENABLED),
      },
      tasks: {
        staleInvites,
        groupsWithoutLead: groupRows.filter((group) => !group.lead).map(({ id, name }) => ({ id, name })),
        groupsWithoutBackup: groupRows.filter((group) => !group.driveBackup).map(({ id, name }) => ({ id, name })),
        leadTransitions: groupRows.filter((group) => group.leadTransitionPending).map(({ id, name }) => ({ id, name })),
        deactivatedOwners: orphaned.map((row) => ({
          id: row.ownerId,
          fullName: ownerNames.get(row.ownerId) ?? null,
          activeApplications: row._count._all,
        })),
      },
      groups: groupRows,
    };
  }
}
