import assert from "node:assert/strict";
import test from "node:test";
import { google } from "googleapis";
import type { calendar_v3 } from "googleapis";
import type { User } from "@prisma/client";
import type { InterviewsRepository } from "../src/repo/interviews.repository";
import { CalendarSync, InterviewService } from "../src/service/interviews.service";
import type { GoogleService } from "../src/module/google";
import type { SystemConfigService } from "../src/service/system-config.service";

test("Calendar invites the candidate and interviewers and syncs the candidate RSVP", async (context) => {
  const actor = { id: "organizer", role: "HR_LEAD", groupId: "group" } as User;
  const candidate = "candidate@example.test";
  const organizer = "organizer@example.test";
  const interviewer = "interviewer@example.test";
  let invitation: calendar_v3.Params$Resource$Events$Insert | undefined;
  let rsvpUpdate: unknown;
  const repository = {
    application: {
      findFirst: async () => ({
        status: "INTERVIEW",
        candidate: { normalizedEmail: candidate, fullName: "Ứng viên" },
        job: { title: "Backend Developer" },
      }),
    },
    interview: {
      create: async () => ({ id: "test-interview" }),
      update: async ({ data }: { data: object }) => data,
      findMany: async () => [{
        id: "test-interview", eventId: "calendar-event", calendarId: "primary",
        googleAccount: {}, attendees: [{ id: "candidate-attendee", email: candidate }],
      }],
    },
    template: {
      findFirst: async () => ({
        subject: "Mời phỏng vấn {{jobTitle}}",
        body: "Chào {{candidateName}}, lịch: {{interviewTime}}. {{interviewLocation}}",
      }),
    },
    attendee: {
      update: async (input: unknown) => { rsvpUpdate = input; },
    },
  } as unknown as InterviewsRepository;
  const provider = {
    own: async () => ({ id: "google-account", email: organizer }),
    auth: async () => undefined,
    recordAuthorizationFailure: async () => assert.fail("Unexpected Calendar error"),
  } as unknown as GoogleService;
  context.mock.method(google, "calendar", () => ({
    events: {
      insert: async (input: calendar_v3.Params$Resource$Events$Insert) => {
        invitation = input;
        return { data: { id: "calendar-event" } };
      },
      get: async () => ({
        data: { attendees: [{ email: candidate, responseStatus: "accepted" }] },
      }),
    },
  }));

  const result = await new InterviewService(repository, provider).schedule(actor, "app", {
    startAt: new Date(Date.now() + 3600000).toISOString(),
    endAt: new Date(Date.now() + 7200000).toISOString(),
    timezone: "Asia/Ho_Chi_Minh",
    mode: "ONLINE",
    interviewerEmails: [organizer, interviewer],
    candidateNote: "Chuẩn bị CV <b>bản mới</b>\nMang theo tài liệu",
    templateId: "f32f329d-91a2-4864-a98f-218bce769a36",
    invitationSubject: "Phỏng vấn {{jobTitle}} – vòng kỹ thuật",
    invitationBody: "Chào {{candidateName}}, lịch: {{interviewTime}}. {{interviewLocation}}. Chuẩn bị dự án gần đây.",
  });

  assert.equal(result.status, "SCHEDULED");
  assert.equal(invitation?.sendUpdates, "all");
  assert.equal(invitation?.requestBody?.summary, "Phỏng vấn Backend Developer – vòng kỹ thuật");
  assert.match(invitation?.requestBody?.description ?? "", /Chào .*lịch: .*Đường dẫn Google Meet trong lời mời lịch/);
  assert.match(invitation?.requestBody?.description ?? "", /Chuẩn bị dự án gần đây/);
  assert.deepEqual(invitation?.requestBody?.attendees, [{ email: candidate }, { email: interviewer }]);
  assert.match(invitation?.requestBody?.description ?? "", /Có, Không hoặc Có thể/);
  assert.match(invitation?.requestBody?.description ?? "", /&lt;b&gt;bản mới&lt;\/b&gt;<br>Mang theo tài liệu/);
  assert.ok((invitation?.requestBody?.description ?? "").indexOf("Chuẩn bị CV") < (invitation?.requestBody?.description ?? "").indexOf("Bạn vui lòng chọn"));

  invitation = undefined;
  await new InterviewService(repository, provider).schedule(actor, "app", {
    startAt: new Date(Date.now() + 3600000).toISOString(),
    endAt: new Date(Date.now() + 7200000).toISOString(),
    timezone: "Asia/Ho_Chi_Minh",
    mode: "ONLINE",
    interviewerEmails: [organizer],
    invitationSubject: "Trao đổi vị trí {{jobTitle}}",
    invitationBody: "Chào {{candidateName}}, hãy chuẩn bị CV.",
  });
  assert.equal(invitation?.requestBody?.summary, "Trao đổi vị trí Backend Developer");
  assert.match(invitation?.requestBody?.description ?? "", /Chào Ứng viên, hãy chuẩn bị CV/);

  const config = {
    snapshot: async () => ({ GOOGLE_ENABLED: true, CALENDAR_SYNC_ENABLED: true }),
  } as unknown as SystemConfigService;
  await new CalendarSync(repository, provider, config).sync();
  assert.deepEqual(rsvpUpdate, {
    where: { id: "candidate-attendee" },
    data: { response: "ACCEPTED" },
  });
});
