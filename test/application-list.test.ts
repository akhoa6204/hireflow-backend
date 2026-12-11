import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { applicationWhere, enrichApplications, listOrder } from "../src/service/application-list";
import type { ApplicationsRepository } from "../src/repo/applications.repository";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const userId = "fbbe4d1b-85e5-4095-8f62-1673d5de5059";
const now = new Date("2026-12-11T00:00:00Z");

test("recruiters only see their own files in their group, whatever owner filter they send", () => {
  const where = applicationWhere({ id: userId, role: "RECRUITER", groupId } as User, { ownerId: "other" } as never, now);
  assert.deepEqual(where.AND.slice(0, 2), [{ jobGroup: { groupId } }, { ownerId: userId }]);
  assert.ok(where.AND.some((part) => (part as { ownerId?: string }).ownerId === "other"));
});

test("admins are not limited to a group", () => {
  const where = applicationWhere({ id: userId, role: "ADMIN", groupId: null } as User, {}, now);
  assert.deepEqual(where.AND, [{}, {}]);
});

test("manual source includes files without any intake; stale means no stage change for 7 days", () => {
  const lead = { id: userId, role: "HR_LEAD", groupId } as User;
  const manual = applicationWhere(lead, { source: "MANUAL" }, now);
  assert.deepEqual(manual.AND[2], { OR: [{ intakes: { none: {} } }, { intakes: { some: { source: "MANUAL" } } }] });
  const stale = applicationWhere(lead, { stale: "true" }, now);
  const cutoff = new Date("2026-12-04T00:00:00Z");
  assert.deepEqual(stale.AND[2], {
    status: { in: ["SCREENING", "INTERVIEW", "EVALUATION", "OFFER"] },
    createdAt: { lt: cutoff },
    histories: { none: { createdAt: { gte: cutoff } } },
  });
  assert.deepEqual(listOrder("name")[0], { candidate: { fullName: "asc" } });
});

test("rows get source, time in stage, average score and pending proposal", async () => {
  const repository = {
    statusHistory: {
      groupBy: async () => [{ applicationId: "a1", to: "INTERVIEW", _max: { createdAt: new Date("2026-12-08T00:00:00Z") } }],
    },
    feedback: {
      findMany: async () => [
        { technical: 4, communication: 5, problemSolving: 3, attendee: { interview: { applicationId: "a1" } } },
        { technical: 5, communication: 5, problemSolving: 5, attendee: { interview: { applicationId: "a1" } } },
      ],
    },
    interview: { findMany: async () => [] },
    decisionProposal: { findMany: async () => [{ id: "p", applicationId: "a2", proposedStatus: "OFFER" }] },
  } as unknown as ApplicationsRepository;
  const [first, second] = await enrichApplications(
    repository,
    [
      { id: "a1", status: "INTERVIEW", createdAt: new Date("2026-12-01T00:00:00Z"), intakes: [{ source: "GMAIL" }] },
      { id: "a2", status: "SCREENING", createdAt: new Date("2026-12-10T00:00:00Z"), intakes: [] },
    ] as never,
    now,
  );
  assert.equal(first.source, "GMAIL");
  assert.equal(first.daysInStage, 3);
  assert.equal(first.avgScore, 4.5);
  assert.equal(second.source, "MANUAL");
  assert.equal(second.daysInStage, 1);
  assert.equal(second.avgScore, null);
  assert.equal(second.pendingProposal?.id, "p");
  assert.equal("intakes" in first, false);
});
