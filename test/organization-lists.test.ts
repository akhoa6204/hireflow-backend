import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { OrganizationService } from "../src/service/organization.service";
import type { OrganizationRepository } from "../src/repo/organization.repository";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const otherGroup = "6f0b0d7e-2a8b-4f43-9d1c-6b1f8f0d2a11";
const userId = "fbbe4d1b-85e5-4095-8f62-1673d5de5059";

function repository(calls: { model: string; method: string; args: any }[], results: Record<string, any> = {}) {
  return new Proxy({}, {
    get: (_t, model: string) => new Proxy({}, {
      get: (_m, method: string) => async (args: any) => {
        calls.push({ model, method, args });
        return results[`${model}.${method}`] ?? (method === "count" ? 0 : []);
      },
    }),
  }) as OrganizationRepository;
}

test("a lead's user list stays inside their group whatever filters they send", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new OrganizationService(repository(calls));
  const lead = { id: userId, role: "HR_LEAD", groupId } as User;
  await service.list(lead, { groupId: otherGroup, unassigned: "true", search: "an", status: "ACTIVE" });
  const where = calls[0].args.where;
  assert.equal(where.groupId, groupId);
  assert.equal(where.status, "ACTIVE");
  assert.equal(where.OR[0].fullName.contains, "an");
  assert.equal(calls[0].args.select.passwordHash, undefined);
});

test("admin user list filters by group, counts the total and adds workload", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new OrganizationService(
    repository(calls, {
      "user.findMany": [{ id: userId, fullName: "Huy" }],
      "user.count": 1,
      "application.groupBy": [{ ownerId: userId, _count: { _all: 7 } }],
      "jobAssignment.groupBy": [{ userId, _count: { _all: 2 } }],
    }),
  );
  const result: any = await service.list({ id: "a", role: "ADMIN", groupId: null } as User, {
    groupId: otherGroup,
    role: "RECRUITER",
    includeTotal: "true",
    includeStats: "true",
  });
  assert.equal(calls[0].args.where.groupId, otherGroup);
  assert.equal(calls[0].args.where.role, "RECRUITER");
  assert.equal(result.meta.total, 1);
  assert.equal(result.data[0].activeApplications, 7);
  assert.equal(result.data[0].openAssignments, 2);
});

test("bad user list filters are rejected", async () => {
  const service = new OrganizationService(repository([]));
  await assert.rejects(service.list({ id: "a", role: "ADMIN", groupId: null } as User, { role: "OWNER" }));
});

test("groups carry open jobs, active applications and backup status", async () => {
  const calls: { model: string; method: string; args: any }[] = [];
  const service = new OrganizationService(
    repository(calls, {
      "group.findMany": [{ id: groupId, name: "Kỹ thuật", driveBackupEnabledAt: new Date(), users: [], _count: { jobGroups: 3 } }],
      "application.groupBy": [{ jobGroupId: "jg", _count: { _all: 9 } }],
      "jobGroup.findMany": [{ id: "jg", groupId }],
    }),
  );
  const [group]: any = await service.groups({ id: userId, role: "HR_LEAD", groupId } as User);
  assert.equal(calls[0].args.where.id, groupId);
  assert.equal(group.openJobs, 3);
  assert.equal(group.activeApplications, 9);
  assert.equal(group.driveBackup, "ENABLED");
  assert.equal(group._count, undefined);
});
