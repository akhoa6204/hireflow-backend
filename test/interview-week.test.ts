import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { InterviewService } from "../src/service/interviews.service";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const lead = { id: "fbbe4d1b-85e5-4095-8f62-1673d5de5059", role: "HR_LEAD", groupId } as User;
const member = "1d3c8f8e-2a4b-4c5d-8e9f-0a1b2c3d4e5f";

function service(capture: { where?: any; userWhere?: any }) {
  const repository = {
    user: {
      findFirst: async (args: any) => {
        capture.userWhere = args.where;
        return { email: "Member@Example.test" };
      },
      findMany: async () => [{ email: "member@example.test", fullName: "Thành viên" }],
    },
    interview: {
      findMany: async (args: any) => {
        if (args.include) {
          capture.where = args.where;
          return [
            { id: "i2", applicationId: "a", startAt: new Date("2026-12-15T03:00:00Z"), attendees: [{ email: "member@example.test" }] },
          ];
        }
        return [
          { id: "i1", applicationId: "a", startAt: new Date("2026-12-01T03:00:00Z") },
          { id: "i2", applicationId: "a", startAt: new Date("2026-12-15T03:00:00Z") },
        ];
      },
    },
  };
  return new (InterviewService as any)(repository) as InterviewService;
}

test("week range, job and interviewer filters stay inside the lead's group", async () => {
  const capture: { where?: any; userWhere?: any } = {};
  const rows: any = await service(capture).list(lead, {
    from: "2026-12-13T17:00:00.000Z",
    to: "2026-12-20T17:00:00.000Z",
    jobId: member,
    interviewerId: member,
  });
  assert.deepEqual(capture.userWhere, { id: member, groupId });
  assert.deepEqual(capture.where.application, { jobGroup: { groupId } });
  assert.deepEqual(capture.where.startAt, { gte: new Date("2026-12-13T17:00:00.000Z"), lt: new Date("2026-12-20T17:00:00.000Z") });
  assert.deepEqual(capture.where.AND[0], { application: { jobId: member } });
  assert.deepEqual(capture.where.AND[1].OR[0], { coordinatorId: member });
  assert.equal(rows[0].round, 2);
  assert.equal(rows[0].attendees[0].name, "Thành viên");
});

test("ranges longer than 62 days are refused", async () => {
  await assert.rejects(
    service({}).list(lead, { from: "2026-10-01T00:00:00.000Z", to: "2026-12-31T00:00:00.000Z" }),
    { message: "Khoảng thời gian không hợp lệ (tối đa 62 ngày)." },
  );
});
