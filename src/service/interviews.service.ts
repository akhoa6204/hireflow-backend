import { Injectable } from "@nestjs/common";
import { User, Recommendation, Prisma } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { google } from "googleapis";
import type { calendar_v3 } from "googleapis";
import { Cron } from "@nestjs/schedule";
import { z } from "zod";
import {
  parse,
  id,
  text,
  email,
  requireThat,
  appAccess,
  token,
  hash,
  page,
} from "../common/core";
import { escapeHtml, hiringCompanyName } from "../common/candidate-mail";
import { SystemConfigService } from "./system-config.service";
import { inheritedConfig } from "../common/system-config-registry";
import { GoogleService } from "../module/google";

import { InterviewsRepository } from "../repo/interviews.repository";

@Injectable()
export class CalendarSync {
  private busy = false;
  constructor(
    private readonly repository: InterviewsRepository,
    private g: GoogleService,
    private readonly config?: SystemConfigService,
  ) {}
  @Cron("*/2 * * * *")
  async sync() {
    if (this.busy) return;
    const values = (await this.config?.snapshot()) ?? inheritedConfig();
    if (this.busy || !values.GOOGLE_ENABLED || !values.CALENDAR_SYNC_ENABLED)
      return;
    this.busy = true;
    try {
      const interviews = await this.repository.interview.findMany({
        where: {
          status: "SCHEDULED",
          eventId: { not: null },
          googleAccount: { status: "CONNECTED", user: { status: "ACTIVE" } },
        },
        include: { googleAccount: true, attendees: true },
      });
      for (const i of interviews) {
        try {
          const api = google.calendar({
            version: "v3",
            auth: await this.g.auth(i.googleAccount),
          });
          const event = (
            await api.events.get({
              calendarId: i.calendarId,
              eventId: i.eventId!,
            })
          ).data;
          if (event.status === "cancelled") {
            await this.repository.interview.update({
              where: { id: i.id },
              data: { status: "CANCELLED" },
            });
            continue;
          }
          const map: Record<
            string,
            "ACCEPTED" | "DECLINED" | "TENTATIVE" | "NEEDS_ACTION"
          > = {
            accepted: "ACCEPTED",
            declined: "DECLINED",
            tentative: "TENTATIVE",
            needsAction: "NEEDS_ACTION",
          };
          for (const a of event.attendees || []) {
            const local = i.attendees.find(
              (x) => x.email.toLowerCase() === a.email?.toLowerCase(),
            );
            if (local)
              await this.repository.attendee.update({
                where: { id: local.id },
                data: {
                  response:
                    map[a.responseStatus || "needsAction"] || "NEEDS_ACTION",
                },
              });
          }
          if (event.hangoutLink)
            await this.repository.interview.update({
              where: { id: i.id },
              data: { meetLink: event.hangoutLink },
            });
        } catch (error) {
          await this.g.recordAuthorizationFailure(i.googleAccount, error);
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

@Injectable()
export class InterviewService {
  constructor(
    private readonly repository: InterviewsRepository,
    private g: GoogleService,
    private readonly config?: SystemConfigService,
  ) {}

  async schedule(
    u: User,

    aid: string,

    b: any,
  ) {
    const a = await appAccess(this.repository, u, aid, true);
    requireThat(a.status === "INTERVIEW", "Application must be interviewing");
    const v = parse(
      z.object({
        startAt: z.string().datetime(),
        endAt: z.string().datetime(),
        timezone: text.max(100),
        mode: z.enum(["ONLINE", "OFFLINE"]),
        location: text.optional(),
        candidateNote: z.string().trim().max(2000).optional(),
        templateId: id.optional(),
        invitationSubject: text
          .max(300)
          .refine((value) => !/[\r\n]/.test(value))
          .optional(),
        invitationBody: text.optional(),
        interviewerEmails: z.array(email).min(1).max(20),
      }),
      b,
    );
    requireThat(
      new Date(v.endAt) > new Date(v.startAt) &&
        new Date(v.startAt) > new Date(),
      "Invalid interview dates",
    );
    requireThat(v.mode === "ONLINE" || v.location, "Location required");
    const ga = await this.g.own(u);
    const auth = await this.g.auth(ga);
    const attendees = [...new Set(v.interviewerEmails)];
    requireThat(
      !attendees.includes(a.candidate.normalizedEmail),
      "Interviewer must be distinct from candidate",
    );
    const organizerEmail = ga.email.toLowerCase();
    const guestInterviewers = attendees.filter(
      (address) => address !== organizerEmail,
    );
    const template = v.templateId
      ? await this.repository.template.findFirst({
          where: {
            id: v.templateId,
            OR: [
              { scope: "PERSONAL", creatorId: u.id },
              ...(u.groupId
                ? [{ scope: "GROUP" as const, groupId: u.groupId }]
                : []),
            ],
          },
        })
      : null;
    requireThat(!v.templateId || template, "Template not found", "missing");
    const templateVars: Record<string, string> = {
      candidateName: a.candidate.fullName,
      jobTitle: a.job.title,
      companyName: hiringCompanyName(await this.config?.snapshot()),
      recruiterName: u.fullName,
      interviewTime: new Intl.DateTimeFormat("vi-VN", {
        dateStyle: "full",
        timeStyle: "short",
        timeZone: v.timezone,
      }).format(new Date(v.startAt)),
      interviewLocation:
        v.mode === "ONLINE"
          ? "Đường dẫn Google Meet trong lời mời lịch"
          : v.location!,
    };
    const render = (value: string) =>
      value.replace(/\{\{(\w+)\}\}/g, (_, key: string) => {
        requireThat(
          templateVars[key] !== undefined,
          "Missing template variable: " + key,
        );
        return templateVars[key];
      });
    const rawSubject =
      v.invitationSubject ?? template?.subject ?? `Phỏng vấn – ${a.job.title}`;
    const rawBody = v.invitationBody ?? template?.body ?? "";
    requireThat(
      !/\{\{meetingLink\}\}/.test(rawSubject + rawBody),
      "Không dùng {{meetingLink}} trong lời mời lịch; đường dẫn Google Meet nằm trong thông tin sự kiện.",
    );
    const invitationSubject = render(rawSubject);
    const invitationBody = render(rawBody);
    const i = await this.repository.interview.create({
      data: {
        applicationId: aid,
        organizerId: u.id,
        googleAccountId: ga.id,
        calendarId: "primary",
        startAt: new Date(v.startAt),
        endAt: new Date(v.endAt),
        timezone: v.timezone,
        mode: v.mode,
        location: v.location,
        attendees: {
          create: [
            { email: a.candidate.normalizedEmail, type: "CANDIDATE" },
            {
              email: ga.email,
              type: attendees.includes(organizerEmail)
                ? "INTERVIEWER"
                : "ORGANIZER",
              response: "ACCEPTED",
            },
            ...guestInterviewers.map((email) => ({
              email,
              type: "INTERVIEWER" as const,
            })),
          ],
        },
      },
    });
    const api = google.calendar({ version: "v3", auth });
    try {
      const result = await api.events.insert({
        calendarId: "primary",
        conferenceDataVersion: 1,
        sendUpdates: "all",
        requestBody: {
          id: i.id.replace(/-/g, ""),
          summary: invitationSubject,
          description: [
            invitationBody &&
              escapeHtml(invitationBody).replace(/\r?\n/g, "<br>"),
            v.candidateNote &&
              escapeHtml(v.candidateNote).replace(/\r?\n/g, "<br>"),
            !/phản hồi Có, Không hoặc Có thể/i.test(invitationBody) &&
              "Bạn vui lòng chọn Có, Không hoặc Có thể trên lời mời lịch để phản hồi.",
            "Nếu cần đổi lịch, bạn có thể đề xuất thời gian mới trên lịch hoặc liên hệ người tổ chức.",
          ]
            .filter(Boolean)
            .join("<br><br>"),
          start: { dateTime: v.startAt, timeZone: v.timezone },
          end: { dateTime: v.endAt, timeZone: v.timezone },
          location: v.location,
          attendees: [a.candidate.normalizedEmail, ...guestInterviewers].map(
            (email) => ({ email }),
          ),
          ...(v.mode === "ONLINE"
            ? {
                conferenceData: {
                  createRequest: {
                    requestId: i.id,
                    conferenceSolutionKey: { type: "hangoutsMeet" },
                  },
                },
              }
            : {}),
        },
      });
      return this.repository.interview.update({
        where: { id: i.id },
        data: {
          eventId: result.data.id,
          meetLink: result.data.hangoutLink,
          status: "SCHEDULED",
        },
      });
    } catch {
      return this.repository.interview.update({
        where: { id: i.id },
        data: { status: "ERROR" },
      });
    }
  }

  async reschedule(actor: User, interviewId: string, body: unknown) {
    parse(id, interviewId);
    const input = parse(
      z.object({
        startAt: z.string().datetime(),
        endAt: z.string().datetime(),
        timezone: text.max(100).optional(),
        mode: z.enum(["ONLINE", "OFFLINE"]),
        location: text.max(300).optional(),
        interviewerEmails: z.array(email).min(1).max(20).optional(),
        attendeesOnly: z.literal(true).optional(),
      }),
      body,
    );
    const startAt = new Date(input.startAt);
    const endAt = new Date(input.endAt);
    requireThat(
      startAt > new Date() && endAt > startAt,
      "Invalid interview dates",
    );
    requireThat(input.mode === "ONLINE" || input.location, "Location required");
    const interview = await this.repository.interview.findUnique({
      where: { id: interviewId },
      include: { googleAccount: true, attendees: true },
    });
    requireThat(interview, "Interview not found", "missing");
    const application = await appAccess(
      this.repository,
      actor,
      interview.applicationId,
      true,
    );
    requireThat(
      interview.organizerId === actor.id,
      "Calendar organizer required",
      "forbidden",
    );
    requireThat(
      interview.status === "SCHEDULED" && interview.eventId,
      "Scheduled Calendar event required",
      "conflict",
    );
    if (input.attendeesOnly)
      requireThat(
        input.interviewerEmails &&
          startAt.getTime() === interview.startAt.getTime() &&
          endAt.getTime() === interview.endAt.getTime() &&
          input.mode === interview.mode &&
          (input.location ?? null) === interview.location,
        "Lịch đã thay đổi. Hãy mở lại chi tiết trước khi sửa người phỏng vấn.",
        "conflict",
      );
    const interviewers = [
      ...new Set(
        input.interviewerEmails ??
          interview.attendees
            .filter((attendee) => attendee.type === "INTERVIEWER")
            .map((attendee) => attendee.email),
      ),
    ];
    const candidateEmail = application.candidate.normalizedEmail;
    requireThat(!interviewers.includes(candidateEmail), "Invalid interviewers");
    const organizerEmail = interview.googleAccount.email.toLowerCase();
    const guestInterviewers = interviewers.filter(
      (address) => address !== organizerEmail,
    );
    const timezone = input.timezone ?? interview.timezone;
    try {
      new Intl.DateTimeFormat("en", { timeZone: timezone });
    } catch {
      requireThat(false, "Invalid timezone");
    }
    const api = google.calendar({
      version: "v3",
      auth: await this.g.auth(interview.googleAccount),
    });
    const currentEvent = input.attendeesOnly
      ? (
          await api.events.get({
            calendarId: interview.calendarId,
            eventId: interview.eventId,
          })
        ).data
      : undefined;
    const existingGuests = new Map(
      currentEvent?.attendees?.map((guest) => [
        guest.email?.toLowerCase(),
        guest,
      ]),
    );
    const attendees = [candidateEmail, ...guestInterviewers].map((address) => {
      const existing = existingGuests.get(address.toLowerCase());
      return existing
        ? {
            email: address,
            responseStatus: existing.responseStatus,
            optional: existing.optional,
            comment: existing.comment,
            additionalGuests: existing.additionalGuests,
          }
        : { email: address };
    });
    const operationId = randomUUID();
    await this.repository.transaction(async (tx) => {
      const reserved = await tx.interview.updateMany({
        where: {
          id: interviewId,
          status: "SCHEDULED",
          startAt: interview.startAt,
          endAt: interview.endAt,
        },
        data: { status: "PENDING" },
      });
      requireThat(
        reserved.count,
        "Interview changed; reload before rescheduling",
        "conflict",
      );
      await tx.operation.create({
        data: {
          id: operationId,
          key: `reschedule:${operationId}`,
          type: "CALENDAR_RESCHEDULE",
          status: "RUNNING",
          payload: {
            actorId: actor.id,
            interviewId,
            startAt: input.startAt,
            endAt: input.endAt,
          },
        },
      });
    });
    try {
      const response = await api.events.patch(
        {
          calendarId: interview.calendarId,
          eventId: interview.eventId,
          conferenceDataVersion: 1,
          sendUpdates: "all",
          requestBody: input.attendeesOnly
            ? { attendees }
            : {
                start: { dateTime: input.startAt, timeZone: timezone },
                end: { dateTime: input.endAt, timeZone: timezone },
                location: input.mode === "OFFLINE" ? input.location : "",
                attendees,
                ...(input.mode === "ONLINE" && interview.mode !== "ONLINE"
                  ? {
                      conferenceData: {
                        createRequest: {
                          requestId: operationId,
                          conferenceSolutionKey: { type: "hangoutsMeet" },
                        },
                      },
                    }
                  : input.mode === "OFFLINE"
                    ? {
                        conferenceData:
                          null as unknown as calendar_v3.Schema$ConferenceData,
                      }
                    : {}),
              },
        },
        currentEvent?.etag
          ? { headers: { "If-Match": currentEvent.etag } }
          : undefined,
      );
      return await this.repository.transaction(async (tx) => {
        await tx.attendee.deleteMany({
          where: {
            interviewId,
            type: "INTERVIEWER",
            email: { notIn: [...interviewers, organizerEmail] },
          },
        });
        await tx.attendee.updateMany({
          where: {
            interviewId,
            email: { equals: organizerEmail, mode: "insensitive" },
          },
          data: {
            type: interviewers.includes(organizerEmail)
              ? "INTERVIEWER"
              : "ORGANIZER",
          },
        });
        await tx.attendee.createMany({
          data: guestInterviewers.map((address) => ({
            interviewId,
            email: address,
            type: "INTERVIEWER" as const,
          })),
          skipDuplicates: true,
        });
        await tx.interview.update({
          where: { id: interviewId },
          data: {
            status: "SCHEDULED",
            startAt,
            endAt,
            timezone,
            mode: input.mode,
            location: input.mode === "OFFLINE" ? input.location : null,
            meetLink:
              input.mode === "ONLINE"
                ? (response.data.hangoutLink ??
                  (interview.mode === "ONLINE" ? interview.meetLink : null))
                : null,
          },
        });
        await tx.operation.update({
          where: { id: operationId },
          data: { status: "SUCCEEDED" },
        });
        return { operationId, status: "SUCCEEDED" };
      });
    } catch {
      await this.repository.transaction(async (tx) => {
        await tx.interview.update({
          where: { id: interviewId },
          data: { status: "ERROR" },
        });
        await tx.operation.update({
          where: { id: operationId },
          data: {
            status: "UNKNOWN",
            lastError: "RESCHEDULE_RECONCILIATION_REQUIRED",
          },
        });
      });
      return { operationId, status: "UNKNOWN" };
    }
  }

  async list(u: User, query: unknown = {}) {
    requireThat(u.role === "ADMIN" || u.groupId, "Group required", "forbidden");
    const { search, includeTotal, month, upcomingOnly, interviewId, from, to, jobId, interviewerId } = parse(
      z.object({
        interviewId: id.optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
        jobId: id.optional(),
        interviewerId: id.optional(),
        search: z.string().trim().min(1).max(120).optional(),
        includeTotal: z.literal("true").optional(),
        upcomingOnly: z.literal("true").optional(),
        month: z
          .string()
          .regex(/^(20\d{2})-(0[1-9]|1[0-2])$/)
          .optional(),
      }),
      query,
    );
    const pagination = page(query);
    const where: Prisma.InterviewWhereInput = {
      id: interviewId,
      ...(u.role === "ADMIN" ? {} : { application: { jobGroup: { groupId: u.groupId! } } }),
      ...(u.role === "RECRUITER" ? { AND: [{ OR: [
        { application: { ownerId: u.id } },
        { coordinatorId: u.id },
      ] }] } : {}),
      ...(upcomingOnly ? { status: { in: ["PENDING", "SCHEDULED"] } } : {}),
    };
    if (search) {
      const contains = { contains: search, mode: "insensitive" as const };
      where.OR = [
        {
          application: {
            candidate: {
              OR: [{ fullName: contains }, { normalizedEmail: contains }],
            },
          },
        },
        {
          application: {
            job: { OR: [{ title: contains }, { code: contains }] },
          },
        },
        { attendees: { some: { email: contains } } },
      ];
    }
    requireThat(
      !from || !to || (new Date(from) < new Date(to) && Date.parse(to) - Date.parse(from) <= 62 * 24 * 60 * 60 * 1000),
      "Khoảng thời gian không hợp lệ (tối đa 62 ngày).",
    );
    const extra: Prisma.InterviewWhereInput[] = [];
    if (jobId) extra.push({ application: { jobId } });
    if (interviewerId) {
      const person = await this.repository.user.findFirst({
        where: { id: interviewerId, ...(u.role === "ADMIN" ? {} : { groupId: u.groupId! }) },
        select: { email: true },
      });
      extra.push(
        person
          ? { OR: [{ coordinatorId: interviewerId }, { attendees: { some: { email: { equals: person.email, mode: "insensitive" } } } }] }
          : { id: { in: [] } },
      );
    }
    if (extra.length) where.AND = [...(Array.isArray(where.AND) ? where.AND : where.AND ? [where.AND] : []), ...extra];
    if (from || to) where.startAt = { gte: from ? new Date(from) : undefined, lt: to ? new Date(to) : undefined };
    if (month) {
      const [year, index] = month.split("-").map(Number);
      const vietnamOffset = 7 * 60 * 60 * 1000;
      where.startAt = {
        gte: new Date(Date.UTC(year, index - 1, 1) - vietnamOffset),
        lt: new Date(Date.UTC(year, index, 1) - vietnamOffset),
      };
    }
    const rows = this.repository.interview.findMany({
      where,
      include: {
        attendees: { include: { feedback: true } },
        coordinator: { select: { fullName: true } },
        organizer: { select: { fullName: true } },
        application: {
          select: {
            id: true,
            ownerId: true,
            candidate: { select: { fullName: true, normalizedEmail: true } },
            job: { select: { id: true, title: true, code: true } },
            jobGroup: { select: { group: { select: { name: true } } } },
          },
        },
      },
      skip: includeTotal ? (pagination.page - 1) * pagination.limit : 0,
      take: includeTotal ? pagination.limit : month ? undefined : from ? 500 : 100,
      orderBy: [{ startAt: month || from ? "asc" : "desc" }, { id: "asc" }],
    }).then((found) => this.withRoundsAndNames(found));
    if (!includeTotal) return rows;
    const [data, total] = await Promise.all([
      rows,
      this.repository.interview.count({ where }),
    ]);
    return { data, meta: { ...pagination, total } };
  }

  /** Adds the round number per application and the names of attendees who are HireFlow users. */
  private async withRoundsAndNames<
    T extends { id: string; applicationId: string; startAt: Date; attendees: { email: string }[] },
  >(rows: T[]) {
    if (!rows.length) return [];
    const [siblings, users] = await Promise.all([
      this.repository.interview.findMany({
        where: { applicationId: { in: [...new Set(rows.map((row) => row.applicationId))] }, status: { not: "CANCELLED" } },
        select: { id: true, applicationId: true, startAt: true },
        orderBy: [{ startAt: "asc" }, { id: "asc" }],
      }),
      this.repository.user.findMany({
        where: { email: { in: [...new Set(rows.flatMap((row) => row.attendees.map((person) => person.email.toLowerCase())))], mode: "insensitive" } },
        select: { email: true, fullName: true },
      }),
    ]);
    const names = new Map(users.map((user) => [user.email.toLowerCase(), user.fullName]));
    return rows.map((row) => {
      const round = siblings.filter((item) => item.applicationId === row.applicationId).findIndex((item) => item.id === row.id) + 1;
      return {
        ...row,
        round: round || null,
        attendees: row.attendees.map((person) => ({ ...person, name: names.get(person.email.toLowerCase()) ?? null })),
      };
    });
  }

  private async assertInterviewCoordinator(
    actor: User, interview: { coordinatorId: string | null; applicationId: string },
  ) {
    if (actor.role !== "ADMIN" && actor.groupId && interview.coordinatorId === actor.id) {
      const application = await this.repository.application.findFirst({
        where: { id: interview.applicationId, jobGroup: { groupId: actor.groupId } },
        select: { id: true },
      });
      requireThat(application, "Interview not found", "missing");
      return;
    }
    await appAccess(this.repository, actor, interview.applicationId, true);
  }

  async complete(
    u: User,

    iid: string,
  ) {
    const i = await this.repository.interview.findUniqueOrThrow({
      where: { id: iid },
    });
    await this.assertInterviewCoordinator(u, i);
    requireThat(
      i.status === "SCHEDULED" && i.startAt <= new Date(),
      "Interview not eligible",
    );
    return this.repository.interview.update({
      where: { id: iid },
      data: { status: "COMPLETED" },
    });
  }

  async cancel(
    u: User,

    iid: string,
  ) {
    const i = await this.repository.interview.findUniqueOrThrow({
      where: { id: iid },
      include: { googleAccount: true },
    });
    await appAccess(this.repository, u, i.applicationId, true);
    requireThat(
      i.organizerId === u.id && i.eventId && i.status === "SCHEDULED",
      "Calendar organizer required",
    );
    const api = google.calendar({
      version: "v3",
      auth: await this.g.auth(i.googleAccount),
    });
    await api.events.delete({
      calendarId: i.calendarId,
      eventId: i.eventId,
      sendUpdates: "all",
    });
    return this.repository.interview.update({
      where: { id: iid },
      data: { status: "CANCELLED" },
    });
  }

  async links(
    u: User,

    iid: string,

    b: any,
  ) {
    const i = await this.repository.interview.findUniqueOrThrow({
      where: { id: iid },
      include: { attendees: true },
    });
    await this.assertInterviewCoordinator(u, i);
    requireThat(i.status === "COMPLETED", "Complete interview first");
    const { attendeeIds } = parse(
      z.object({ attendeeIds: z.array(id).min(1).max(20) }),
      b,
    );
    const ga = await this.g.own(u);
    const gmail = google.gmail({ version: "v1", auth: await this.g.auth(ga) });
    const results = [];
    for (const aid of new Set(attendeeIds)) {
      const a = i.attendees.find(
        (x) => x.id === aid && x.type === "INTERVIEWER",
      );
      requireThat(a, "Invalid attendee");
      requireThat(
        !(await this.repository.feedback.findUnique({
          where: { attendeeId: aid },
        })),
        "Already submitted",
      );
      const raw = token();
      await this.repository.transaction(async (t) => {
        await t.$queryRaw`SELECT id FROM "Attendee" WHERE id=${aid}::uuid FOR UPDATE`;
        requireThat(
          !(await t.feedback.findUnique({ where: { attendeeId: aid } })),
          "Already submitted",
        );
        await t.feedbackToken.updateMany({
          where: { attendeeId: aid, usedAt: null, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await t.feedbackToken.create({
          data: {
            attendeeId: aid,
            tokenHash: hash(raw),
            expiresAt: new Date(Date.now() + 72 * 3600000),
          },
        });
      });
      const message = `To: ${a.email}\r\nSubject: HireFlow interview feedback\r\nContent-Type: text/plain; charset=UTF-8\r\n\r\nSubmit feedback within 72 hours: ${process.env.APP_ORIGIN}/feedback#token=${raw}`;
      try {
        await gmail.users.messages.send({
          userId: "me",
          requestBody: { raw: Buffer.from(message).toString("base64url") },
        });
        results.push({ attendeeId: aid, status: "SENT" });
      } catch {
        results.push({ attendeeId: aid, status: "UNKNOWN" });
      }
    }
    return results;
  }

  async view(raw: string) {
    requireThat(
      typeof raw === "string" && /^[a-f0-9]{64}$/.test(raw),
      "Invalid token",
    );
    const t = await this.repository.feedbackToken.findUnique({
      where: { tokenHash: hash(raw) },
      include: {
        attendee: {
          include: {
            interview: {
              include: {
                application: { include: { candidate: true, job: true } },
              },
            },
          },
        },
      },
    });
    requireThat(
      t &&
        !t.usedAt &&
        !t.revokedAt &&
        t.expiresAt > new Date() &&
        t.attendee.type === "INTERVIEWER" &&
        t.attendee.interview.status === "COMPLETED",
      "Invalid or expired token",
    );
    return {
      candidateName: t.attendee.interview.application.candidate.fullName,
      jobTitle: t.attendee.interview.application.job.title,
    };
  }

  async feedback(b: any) {
    const v = parse(
      z.object({
        token: z.string().regex(/^[a-f0-9]{64}$/),
        technical: z.number().int().min(1).max(5),
        communication: z.number().int().min(1).max(5),
        problemSolving: z.number().int().min(1).max(5),
        strengths: text.optional(),
        weaknesses: text.optional(),
        recommendation: z.nativeEnum(Recommendation),
      }),
      b,
    );
    return this.repository.transaction(async (t) => {
      const x = await t.feedbackToken.findUnique({
        where: { tokenHash: hash(v.token) },
        include: { attendee: { include: { interview: true } } },
      });
      requireThat(
        x &&
          x.attendee.type === "INTERVIEWER" &&
          x.attendee.interview.status === "COMPLETED",
        "Invalid token",
      );
      await t.$queryRaw`SELECT id FROM "Attendee" WHERE id=${x.attendeeId}::uuid FOR UPDATE`;
      const result = await t.feedbackToken.updateMany({
        where: {
          id: x.id,
          usedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      requireThat(result.count, "Invalid or expired token");
      const { token: _, ...scores } = v;
      await t.feedback.create({
        data: { ...scores, attendeeId: x.attendeeId },
      });
      return { submitted: true };
    });
  }
}
