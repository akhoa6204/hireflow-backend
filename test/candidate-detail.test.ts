import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { ApplicationsService } from "../src/service/applications.service";
import type { ApplicationsRepository } from "../src/repo/applications.repository";
import type { SystemConfigService } from "../src/service/system-config.service";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const appId = "8c6b0f8e-7a0f-4d5e-9a77-0d6c3f0b1a11";
const lead = { id: "fbbe4d1b-85e5-4095-8f62-1673d5de5059", role: "HR_LEAD", groupId } as User;

test("candidate detail lists only mail from the caller's own mailbox and marks submitted feedback", async () => {
  let emailWhere: unknown;
  const application = {
    id: appId,
    candidateId: "c",
    candidate: { phone: null },
    intakes: [],
    documents: [],
    jobGroup: null,
  };
  const repository = {
    application: {
      findFirst: async () => ({ ...application, ownerId: lead.id }),
      findUnique: async () => application,
    },
    candidate: { count: async () => 0 },
    interview: {
      findMany: async () => [
        { id: "i", attendees: [{ id: "x", email: "a@example.test", type: "INTERVIEWER", response: "ACCEPTED", feedback: { id: "f" } }] },
      ],
    },
    emailMessage: {
      findMany: async (args: { where: unknown }) => {
        emailWhere = args.where;
        return [{ id: "m", subject: "Hẹn phỏng vấn", body: "Xin chào\n\n  bạn", direction: "OUTBOUND" }];
      },
    },
  } as unknown as ApplicationsRepository;
  const detail: any = await new ApplicationsService(repository, {} as SystemConfigService).detail(lead, appId);
  assert.deepEqual(emailWhere, { applicationId: appId, googleAccount: { userId: lead.id } });
  assert.equal(detail.emails[0].snippet, "Xin chào bạn");
  assert.equal("body" in detail.emails[0], false);
  assert.deepEqual(detail.schedule[0].attendees[0], {
    id: "x",
    email: "a@example.test",
    type: "INTERVIEWER",
    response: "ACCEPTED",
    submitted: true,
  });
});
