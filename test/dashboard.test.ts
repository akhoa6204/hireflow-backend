import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { averageDays, cumulativeFunnel, periodWindow, vietnamDayStart } from "../src/common/dashboard-period";
import { DashboardService } from "../src/service/dashboard.service";
import type { DashboardRepository } from "../src/repo/dashboard.repository";
import type { SystemConfigService } from "../src/service/system-config.service";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const userId = "fbbe4d1b-85e5-4095-8f62-1673d5de5059";

test("periods follow the Vietnam calendar", () => {
  // 2026-12-10 18:30 UTC is Friday 2026-12-11 01:30 in Vietnam.
  const now = new Date("2026-12-10T18:30:00Z");
  assert.equal(vietnamDayStart(now).toISOString(), "2026-12-10T17:00:00.000Z");
  const week = periodWindow("week", now);
  assert.equal(week.from.toISOString(), "2026-12-06T17:00:00.000Z");
  assert.equal(week.to.toISOString(), "2026-12-13T17:00:00.000Z");
  assert.equal(week.previousFrom.toISOString(), "2026-11-29T17:00:00.000Z");
  const quarter = periodWindow("quarter", now);
  assert.equal(quarter.from.toISOString(), "2026-09-30T17:00:00.000Z");
  assert.equal(quarter.to.toISOString(), "2026-12-31T17:00:00.000Z");
  assert.equal(periodWindow("month", now).previousFrom.toISOString(), "2026-10-31T17:00:00.000Z");
});

test("funnel counts each application at every stage it reached", () => {
  const funnel = cumulativeFunnel([
    { status: "SCREENING", history: [] },
    { status: "REJECTED", history: ["INTERVIEW", "REJECTED"] },
    { status: "HIRED", history: ["INTERVIEW", "EVALUATION", "OFFER", "HIRED"] },
  ]);
  assert.deepEqual(funnel.map((row) => row.count), [3, 2, 1, 1, 1]);
  assert.equal(averageDays([]), null);
  assert.equal(
    averageDays([{ from: new Date("2026-01-01T00:00:00Z"), to: new Date("2026-01-21T00:00:00Z") }]),
    20,
  );
});

function recordingRepository(calls: { model: string; method: string; args: any }[]) {
  const model = (name: string) =>
    new Proxy(
      {},
      {
        get: (_target, method: string) => async (args: any) => {
          calls.push({ model: name, method, args });
          return method === "count" ? 0 : [];
        },
      },
    );
  return new Proxy({}, { get: (_target, name: string) => model(name) }) as DashboardRepository;
}

test("recruiter dashboard is scoped to their group and their own applications", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new DashboardService(recordingRepository(calls), {} as SystemConfigService);
  const actor = { id: userId, role: "RECRUITER", groupId } as User;
  const result = await service.summary(actor, { period: "month" }, new Date("2026-12-11T03:00:00Z"));
  assert.equal(result.role, "RECRUITER");

  const applicationQueries = calls.filter((call) => call.model === "application");
  assert.ok(applicationQueries.length > 0);
  for (const call of applicationQueries) {
    assert.deepEqual(call.args.where.jobGroup, { groupId });
    assert.equal(call.args.where.ownerId, userId);
  }
  for (const call of calls.filter((item) => item.model === "interview")) {
    const scope = call.args.where.AND?.[0] ?? call.args.where;
    assert.deepEqual(scope.application, { jobGroup: { groupId } });
    assert.deepEqual(scope.OR, [{ application: { ownerId: userId } }, { coordinatorId: userId }]);
  }
  const proposals = calls.filter((call) => call.model === "decisionProposal");
  for (const call of proposals) assert.equal(call.args.where.proposerId, userId);
  const intake = calls.find((call) => call.model === "intake");
  assert.equal(intake?.args.where.sourceOwnerId, userId);
});

test("HR lead dashboard covers the whole group", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new DashboardService(recordingRepository(calls), {} as SystemConfigService);
  await service.summary({ id: userId, role: "HR_LEAD", groupId } as User, {}, new Date());
  for (const call of calls.filter((item) => item.model === "application")) {
    assert.deepEqual(call.args.where.jobGroup, { groupId });
    assert.equal(call.args.where.ownerId, undefined);
  }
  assert.equal(calls.find((call) => call.model === "intake")?.args.where.sourceGroupId, groupId);
});

test("recruitment dashboard requires a group and a valid period", async () => {
  const service = new DashboardService(recordingRepository([]), {} as SystemConfigService);
  assert.throws(() => service.summary({ id: userId, role: "RECRUITER", groupId: null } as User), {
    message: "Group required",
  });
  assert.throws(() => service.summary({ id: userId, role: "HR_LEAD", groupId } as User, { period: "year" }));
});

test("admin dashboard reports integrations and groups without a lead", async () => {
  const repository = {
    user: {
      groupBy: async (args: any) =>
        args.by[0] === "status"
          ? [{ status: "ACTIVE", _count: { _all: 4 } }, { status: "INVITED", _count: { _all: 1 } }]
          : [],
      findMany: async () => [],
    },
    group: {
      findMany: async () => [
        {
          id: groupId,
          name: "Sản phẩm",
          driveBackupEnabledAt: null,
          driveBackupFolderId: null,
          leadTransition: null,
          users: [{ id: userId, fullName: "Chuyên viên", role: "RECRUITER", status: "ACTIVE" }],
          jobGroups: [{ id: "jg", job: { status: "OPEN" } }],
        },
      ],
    },
    job: { count: async () => 1 },
    application: {
      count: async () => 2,
      groupBy: async (args: any) => (args.by[0] === "jobGroupId" ? [{ jobGroupId: "jg", _count: { _all: 2 } }] : []),
    },
  } as unknown as DashboardRepository;
  const config = { snapshot: async () => ({ GOOGLE_ENABLED: false, SMTP_ENABLED: false, CLOUDINARY_ENABLED: false }) };
  const result = await new DashboardService(repository, config as unknown as SystemConfigService).summary({
    id: userId,
    role: "ADMIN",
    groupId: null,
  } as User);
  assert.equal(result.role, "ADMIN");
  if (result.role !== "ADMIN") return;
  assert.equal(result.kpis.activeAccounts, 4);
  assert.equal(result.kpis.groupsWithoutLead, 1);
  assert.deepEqual(result.groups[0], {
    id: groupId,
    name: "Sản phẩm",
    lead: null,
    members: 1,
    openJobs: 1,
    activeApplications: 2,
    driveBackup: false,
    leadTransitionPending: false,
  });
  assert.equal(result.integrations.google.configured, false);
});
