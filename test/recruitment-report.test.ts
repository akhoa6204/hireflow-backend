import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { TalentService } from "../src/service/talent.service";
import type { TalentRepository } from "../src/repo/talent.repository";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const userId = "fbbe4d1b-85e5-4095-8f62-1673d5de5059";
const jobGroupId = "0b8a6f1e-6a43-4b8e-9d55-2f4f1f3b7c10";

function fakeRepository(calls: { model: string; method: string; args: any }[]) {
  const data: Record<string, Record<string, any>> = {
    application: {
      groupBy: (args: any) =>
        args.by.includes("jobGroupId")
          ? [
              { jobGroupId, status: "SCREENING", _count: { _all: 3 } },
              { jobGroupId, status: "HIRED", _count: { _all: 1 } },
            ]
          : args.by.includes("ownerId")
            ? [{ ownerId: userId, status: "HIRED", _count: { _all: 1 } }]
            : [
                { status: "SCREENING", _count: { _all: 3 } },
                { status: "HIRED", _count: { _all: 1 } },
                { status: "REJECTED", _count: { _all: 2 } },
              ],
      findMany: () => [
        { status: "SCREENING", histories: [] },
        { status: "HIRED", histories: [{ to: "INTERVIEW" }, { to: "OFFER" }, { to: "HIRED" }] },
        { status: "REJECTED", histories: [{ to: "INTERVIEW" }, { to: "REJECTED" }] },
      ],
    },
    jobGroup: {
      findMany: () => [{ id: jobGroupId, quota: 2, job: { id: "j", title: "QA", code: "QA-1", status: "OPEN" }, _count: { applications: 1 } }],
    },
    intake: { groupBy: () => [{ source: "GMAIL", _count: { _all: 4 } }] },
    statusHistory: {
      findMany: () => [
        { createdAt: new Date("2026-12-11T00:00:00Z"), application: { createdAt: new Date("2026-11-21T00:00:00Z"), intakes: [{ source: "GMAIL" }] } },
        { createdAt: new Date("2026-12-11T00:00:00Z"), application: { createdAt: new Date("2026-12-01T00:00:00Z"), intakes: [] } },
      ],
    },
    user: { findMany: () => [{ id: userId, fullName: "Huy Phạm" }] },
  };
  return new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, method: string) => async (args: any) => {
        calls.push({ model, method, args });
        return data[model][method](args);
      },
    }),
  }) as TalentRepository;
}

test("recruiter report only counts their own applications", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new TalentService(fakeRepository(calls));
  const result = await service.report({ id: userId, role: "RECRUITER", groupId } as User, {});
  assert.equal(result.scope, "mine");
  for (const call of calls.filter((c) => c.model === "application")) {
    assert.equal(call.args.where.ownerId, userId);
    assert.equal(call.args.where.jobGroup.groupId, groupId);
  }
  const hires = calls.find((c) => c.model === "statusHistory")!;
  assert.equal(hires.args.where.application.ownerId, userId);
  const jobs = calls.find((c) => c.model === "jobGroup")!;
  assert.equal(jobs.args.select._count.select.applications.where.ownerId, userId);
});

test("lead report summarises funnel, time to hire and hires by source", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new TalentService(fakeRepository(calls));
  const result = await service.report({ id: userId, role: "HR_LEAD", groupId } as User, {});
  assert.equal(result.scope, "group");
  assert.equal(calls.find((c) => c.model === "application")!.args.where.ownerId, undefined);
  assert.deepEqual(result.totals, { applications: 6, active: 3, hired: 1, rejected: 2 });
  assert.deepEqual(result.funnel.map((row) => row.count), [3, 2, 1, 1, 1]);
  assert.deepEqual(result.timeToHire, { avgDays: 15, hires: 2 });
  assert.deepEqual(result.hiredBySource, [
    { source: "GMAIL", count: 1 },
    { source: "MANUAL", count: 1 },
  ]);
  assert.equal(result.jobs[0].applications, 4);
  assert.equal(result.jobs[0].hired, 1);
});

test("admins cannot open the recruitment report", async () => {
  const service = new TalentService(fakeRepository([]));
  await assert.rejects(service.report({ id: userId, role: "ADMIN", groupId: null } as User, {}));
});
