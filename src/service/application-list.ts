import { AppStatus, Prisma, Source, User } from "@prisma/client";
import { z } from "zod";
import { id } from "../common/core";
import type { ApplicationsRepository } from "../repo/applications.repository";

const DAY = 24 * 60 * 60 * 1000;
export const STALE_DAYS = 7;
export const activeStatuses: AppStatus[] = ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"];

export const listFilters = z.object({
  jobId: id.optional(),
  ownerId: id.optional(),
  status: z.nativeEnum(AppStatus).optional(),
  source: z.nativeEnum(Source).optional(),
  search: z.string().trim().min(1).max(120).optional(),
  from: z.string().datetime().optional(),
  to: z.string().datetime().optional(),
  stale: z.enum(["true", "false"]).optional(),
  sort: z.enum(["newest", "updated", "name"]).optional(),
  includeTotal: z.enum(["true", "false"]).optional(),
});

export type ListFilters = z.infer<typeof listFilters>;

/** Applications visible to the user, narrowed by the list filters. Status is left to the caller. */
export function applicationWhere(u: User, filters: Omit<ListFilters, "status">, now = new Date()) {
  const { jobId, ownerId, source, search, from, to, stale } = filters;
  const cutoff = new Date(now.valueOf() - STALE_DAYS * DAY);
  const and: Prisma.ApplicationWhereInput[] = [
    u.role === "ADMIN" ? {} : { jobGroup: { groupId: u.groupId! } },
    u.role === "RECRUITER" ? { ownerId: u.id } : {},
  ];
  if (jobId) and.push({ jobId });
  if (ownerId) and.push({ ownerId });
  if (from || to) and.push({ createdAt: { gte: from ? new Date(from) : undefined, lt: to ? new Date(to) : undefined } });
  if (source === "MANUAL") and.push({ OR: [{ intakes: { none: {} } }, { intakes: { some: { source } } }] });
  else if (source) and.push({ intakes: { some: { source } } });
  if (stale === "true")
    and.push({
      status: { in: activeStatuses },
      createdAt: { lt: cutoff },
      histories: { none: { createdAt: { gte: cutoff } } },
    });
  if (search)
    and.push({
      candidate: {
        OR: [
          { fullName: { contains: search, mode: "insensitive" } },
          { normalizedEmail: { contains: search, mode: "insensitive" } },
          { phone: { contains: search } },
        ],
      },
    });
  return { AND: and } satisfies Prisma.ApplicationWhereInput;
}

export function listOrder(sort: ListFilters["sort"]): Prisma.ApplicationOrderByWithRelationInput[] {
  if (sort === "updated") return [{ updatedAt: "desc" }, { id: "desc" }];
  if (sort === "name") return [{ candidate: { fullName: "asc" } }, { id: "asc" }];
  return [{ createdAt: "desc" }, { id: "desc" }];
}

type ListRow = { id: string; status: AppStatus; createdAt: Date; intakes: { source: Source }[] };

/** Adds source, time in stage, average interview score, next interview and pending proposal to list rows. */
export async function enrichApplications<T extends ListRow>(repository: ApplicationsRepository, rows: T[], now = new Date()) {
  if (!rows.length) return [];
  const ids = rows.map((row) => row.id);
  const [entered, feedback, interviews, proposals] = await Promise.all([
    repository.statusHistory.groupBy({
      by: ["applicationId", "to"],
      where: { applicationId: { in: ids } },
      _max: { createdAt: true },
    }),
    repository.feedback.findMany({
      where: { attendee: { interview: { applicationId: { in: ids } } } },
      select: {
        technical: true,
        communication: true,
        problemSolving: true,
        attendee: { select: { interview: { select: { applicationId: true } } } },
      },
    }),
    repository.interview.findMany({
      where: { applicationId: { in: ids }, status: { in: ["PENDING", "SCHEDULED"] }, startAt: { gte: now } },
      orderBy: { startAt: "asc" },
      select: { id: true, applicationId: true, startAt: true, status: true },
    }),
    repository.decisionProposal.findMany({
      where: { applicationId: { in: ids }, status: "PENDING" },
      select: { id: true, applicationId: true, proposedStatus: true },
    }),
  ]);
  return rows.map(({ intakes, ...row }) => {
    const enteredAt =
      entered.find((item) => item.applicationId === row.id && item.to === row.status)?._max.createdAt ?? row.createdAt;
    const scores = feedback
      .filter((item) => item.attendee.interview.applicationId === row.id)
      .map((item) => (item.technical + item.communication + item.problemSolving) / 3);
    return {
      ...row,
      source: intakes[0]?.source ?? "MANUAL",
      stageEnteredAt: enteredAt,
      daysInStage: Math.floor((now.valueOf() - enteredAt.valueOf()) / DAY),
      avgScore: scores.length ? Math.round((scores.reduce((sum, value) => sum + value, 0) / scores.length) * 10) / 10 : null,
      feedbackCount: scores.length,
      nextInterview: interviews.find((item) => item.applicationId === row.id) ?? null,
      pendingProposal: proposals.find((item) => item.applicationId === row.id) ?? null,
    };
  });
}
