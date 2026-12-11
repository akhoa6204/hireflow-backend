import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { JobsService } from "../src/service/jobs.service";
import type { JobsRepository } from "../src/repo/jobs.repository";

const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const jobId = "8c6b0f8e-7a0f-4d5e-9a77-0d6c3f0b1a11";
const lead = { id: "fbbe4d1b-85e5-4095-8f62-1673d5de5059", role: "HR_LEAD", groupId, status: "ACTIVE" } as User;
const memberA = "1d3c8f8e-2a4b-4c5d-8e9f-0a1b2c3d4e5f";
const memberB = "2d3c8f8e-2a4b-4c5d-8e9f-0a1b2c3d4e5f";

function repository(tx: Record<string, unknown>) {
  return { transaction: async (fn: (client: unknown) => unknown) => fn(tx) } as unknown as JobsRepository;
}

test("only HR leads with a group can assign recruiters", async () => {
  const service = new JobsService(repository({}));
  for (const actor of [{ ...lead, role: "RECRUITER" }, { ...lead, role: "ADMIN" }, { ...lead, groupId: null }]) {
    await assert.rejects(service.assign(actor as User, jobId, { userIds: [] }), { message: "Group required" });
  }
});

test("assignment is limited to active members of the lead's own group", async () => {
  const calls: { method: string; args: any }[] = [];
  const tx = {
    jobGroup: {
      findFirst: async (args: any) => {
        assert.deepEqual(args.where, { jobId, groupId, active: true });
        return { id: "jg", job: { status: "OPEN" } };
      },
    },
    user: {
      findMany: async (args: any) => {
        assert.equal(args.where.groupId, groupId);
        assert.equal(args.where.status, "ACTIVE");
        return [{ id: memberA }];
      },
    },
    jobAssignment: {
      updateMany: async (args: any) => calls.push({ method: "updateMany", args }),
      upsert: async (args: any) => calls.push({ method: "upsert", args }),
      findMany: async () => [],
    },
  };
  const service = new JobsService(repository(tx));
  await assert.rejects(service.assign(lead, jobId, { userIds: [memberA, memberB] }), {
    message: "Chỉ giao cho thành viên đang hoạt động trong nhóm.",
  });
  assert.equal(calls.length, 0);

  await service.assign(lead, jobId, { userIds: [memberA, memberA] });
  assert.deepEqual(calls[0], {
    method: "updateMany",
    args: { where: { jobGroupId: "jg", userId: { notIn: [memberA] }, active: true }, data: { active: false } },
  });
  assert.equal(calls.filter((call) => call.method === "upsert").length, 1);
});

test("closed or foreign jobs cannot be assigned", async () => {
  const closed = new JobsService(repository({ jobGroup: { findFirst: async () => ({ id: "jg", job: { status: "CLOSED" } }) } }));
  await assert.rejects(closed.assign(lead, jobId, { userIds: [] }), { message: "Vị trí đã đóng." });
  const foreign = new JobsService(repository({ jobGroup: { findFirst: async () => null } }));
  await assert.rejects(foreign.assign(lead, jobId, { userIds: [] }), { message: "Vị trí chưa được phân bổ cho nhóm của bạn." });
});

test("list filters positions assigned to the recruiter and scopes stats to their files", async () => {
  const recruiter = { ...lead, role: "RECRUITER" } as User;
  let jobWhere: any;
  let statsWhere: any;
  const repo = {
    job: {
      findMany: async (args: any) => {
        jobWhere = args.where;
        return [{ id: jobId }];
      },
      count: async () => 1,
    },
    application: {
      groupBy: async (args: any) => {
        statsWhere = args.where;
        return [{ jobId, status: "INTERVIEW", _count: { _all: 2 } }, { jobId, status: "HIRED", _count: { _all: 1 } }];
      },
    },
  } as unknown as JobsRepository;
  const result: any = await new JobsService(repo).list(recruiter, { mine: "true", includeStats: "true", includeTotal: "true" });
  assert.ok(
    jobWhere.AND.some((part: any) => part.groups?.some?.assignments?.some?.userId === recruiter.id),
  );
  assert.deepEqual(statsWhere, { jobGroup: { groupId }, ownerId: recruiter.id, jobId: { in: [jobId] } });
  assert.deepEqual(result.data[0].stats, { stages: { INTERVIEW: 2, HIRED: 1 }, total: 3, hired: 1 });
});
