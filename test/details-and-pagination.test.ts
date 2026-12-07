import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import { OrganizationService } from "../src/service/organization.service";
import { MailService, SourcesServiceHttp } from "../src/service/communication.service";
import { JobsService } from "../src/service/jobs.service";
import type { OrganizationRepository } from "../src/repo/organization.repository";
import type { CommunicationRepository } from "../src/repo/communication.repository";
import type { JobsRepository } from "../src/repo/jobs.repository";

const resourceId = "fbbe4d1b-85e5-4095-8f62-1673d5de5059";
const groupId = "51e3461e-bc85-4637-bc33-21ecbc5359dd";
const actor = { id: resourceId, role: "HR_LEAD", groupId } as User;

test("user detail scopes HR Lead to their group and selects safe fields", async () => {
  const repo = {
    user: {
      findFirst: async (args: { where: unknown; select: Record<string, unknown> }) => {
        assert.deepEqual(args.where, { id: resourceId, groupId });
        assert.equal(args.select.passwordHash, undefined);
        return null;
      },
    },
  } as unknown as OrganizationRepository;
  await assert.rejects(new OrganizationService(repo).userDetail(actor, resourceId), { message: "User not found" });
});

test("foreign group detail is rejected before looking it up", async () => {
  const repo = {} as OrganizationRepository;
  await assert.rejects(new OrganizationService(repo).groupDetail(actor, resourceId), { message: "Group not found" });
});

test("only admins can invite accounts", async () => {
  const service = new OrganizationService({} as OrganizationRepository);
  for (const role of ["HR_LEAD", "RECRUITER"] as const) {
    await assert.rejects(
      service.invite({ ...actor, role }, {
        email: "new@example.test",
        fullName: "New Recruiter",
        role: "RECRUITER",
        groupId,
      }),
      { message: "Forbidden invitation" },
    );
  }
});

test("only a lead of the group can save its membership without editing metadata", () => {
  const service = new OrganizationService({} as OrganizationRepository);
  assert.throws(
    () => service.updateGroup(actor, resourceId, { removeMemberIds: [actor.id] }),
    { message: "Group forbidden" },
  );
  assert.throws(
    () => service.updateGroup({ ...actor, role: "RECRUITER" }, groupId, {}),
    { message: "Group forbidden" },
  );
  assert.throws(
    () => service.updateGroup(actor, groupId, { description: "" }),
    { message: "Only administrators can edit group information" },
  );
});

test("lead can save removals and additions in the same group transaction", async () => {
  const removedId = "3baf77be-f960-4771-bbc0-82bb21f99616";
  const addedId = "f25cbded-bc84-44ac-bc42-8156730b8285";
  const updated: unknown[] = [];
  const noWork = { count: async () => 0 };
  const group = { id: groupId };
  const tx = {
    $queryRaw: async () => [],
    group: { findUniqueOrThrow: async () => group },
    user: {
      findFirst: async () => ({ role: "RECRUITER" }),
      findUnique: async () => ({ groupId: null, role: "RECRUITER", status: "ACTIVE" }),
      update: async (args: unknown) => updated.push(args),
    },
    googleForm: {
      updateMany: async (args: unknown) => assert.deepEqual(args, {
        where: { googleAccount: { userId: removedId } },
        data: { status: "DISCONNECTED" },
      }),
    },
    formMapping: {
      deleteMany: async (args: unknown) => assert.deepEqual(args, {
        where: { form: { googleAccount: { userId: removedId } }, jobGroup: { groupId } },
      }),
    },
    application: noWork,
    job: noWork,
    interview: noWork,
  };
  const repo = {
    transaction: async (operation: (client: typeof tx) => unknown) => operation(tx),
  } as unknown as OrganizationRepository;

  assert.equal(await new OrganizationService(repo).updateGroup(actor, groupId, {
    memberIds: [addedId],
    removeMemberIds: [removedId],
  }), group);
  assert.deepEqual(updated.map((record) => {
    const { where, data } = record as { where: { id: string }; data: { groupId: string | null } };
    return [where.id, data.groupId];
  }), [[removedId, null], [addedId, groupId]]);
});

test("reactivation cannot restore a second active lead in the group", async () => {
  const admin = { ...actor, role: "ADMIN" } as User;
  const tx = {
    $queryRaw: async () => [],
    user: {
      findUnique: async () => ({ status: "DEACTIVATED", passwordHash: "existing", groupId, role: "HR_LEAD" }),
      findFirst: async () => ({ id: groupId }),
      update: async () => assert.fail("Must not activate a second lead"),
    },
  };
  const repo = {
    transaction: async (operation: (client: typeof tx) => unknown) => operation(tx),
  } as unknown as OrganizationRepository;
  await assert.rejects(new OrganizationService(repo).reactivate(admin, resourceId), { message: "Group already has lead" });
});

test("lead form detail remains scoped to their group", async () => {
  const repo = {
    googleForm: {
      findFirst: async (args: { where: unknown; select: Record<string, unknown> }) => {
        assert.deepEqual(args.where, { id: resourceId, googleAccount: { user: { groupId } } });
        assert.deepEqual(args.select.googleAccount, { select: { userId: true, user: { select: { groupId: true } } } });
        return null;
      },
    },
  } as unknown as CommunicationRepository;
  const service = new SourcesServiceHttp(repo, {} as never, {} as never);
  await assert.rejects(service.formDetail(actor, resourceId), { message: "Form not found" });
});

test("job pagination uses the same filter and access scope for rows and count", async () => {
  let scopedWhere: unknown;
  const repo = {
    job: {
      findMany: async (args: { where: unknown; skip: number; take: number }) => {
        scopedWhere = args.where;
        assert.equal(args.skip, 20);
        assert.equal(args.take, 20);
        assert.match(JSON.stringify(args.where), /"status":"OPEN"/);
        assert.match(JSON.stringify(args.where), new RegExp(groupId));
        return [];
      },
      count: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, scopedWhere);
        return 21;
      },
    },
  } as unknown as JobsRepository;
  const query = { page: "2", limit: "20", status: "OPEN" };
  const service = new JobsService(repo);
  assert.deepEqual(await service.list(actor, query), []);
  assert.deepEqual(await service.list(actor, { ...query, includeTotal: "true" }), {
    data: [], meta: { page: 2, limit: 20, total: 21 },
  });
});

test("mail detail rejects messages outside the actor's mailbox", async () => {
  const repo = {
    emailMessage: {
      findFirst: async ({ where }: { where: unknown }) => {
        assert.deepEqual(where, { id: resourceId, googleAccount: { userId: actor.id } });
        return null;
      },
      findMany: async () => assert.fail("Must not read a private thread without an owned message"),
    },
  } as unknown as CommunicationRepository;
  await assert.rejects(new SourcesServiceHttp(repo, {} as never, {} as never).messageDetail(actor, resourceId), {
    message: "Message not found",
  });
});

test("operation status scopes by requester and excludes provider payload", async () => {
  const repo = {
    operation: {
      findFirst: async ({ where, select }: { where: unknown; select: unknown }) => {
        assert.deepEqual(where, { id: resourceId, payload: { path: ["actorId"], equals: actor.id } });
        assert.deepEqual(select, { id: true, type: true, status: true, createdAt: true });
        return { id: resourceId, type: "GMAIL_SEND", status: "UNKNOWN", createdAt: new Date(0) };
      },
    },
  } as unknown as CommunicationRepository;
  assert.equal((await new MailService(repo, {} as never).operationStatus(actor, resourceId)).status, "UNKNOWN");
});

test("only admins can change a recruiting role and only while the account is unassigned", async () => {
  const admin = { ...actor, role: "ADMIN" } as User;
  const record: { role: User["role"]; groupId: string | null } = { role: "RECRUITER", groupId: null };
  const tx = {
    user: {
      findUnique: async () => record,
      update: async ({ where, data }: { where: unknown; data: unknown }) => {
        assert.deepEqual(where, { id: resourceId, groupId: null, role: "RECRUITER" });
        assert.deepEqual(data, { fullName: "Test Recruiter", role: "HR_LEAD" });
        return { role: "HR_LEAD" };
      },
    },
  };
  const repo = {
    transaction: async (operation: (client: typeof tx) => unknown) => operation(tx),
  } as unknown as OrganizationRepository;
  const service = new OrganizationService(repo);
  const input = { fullName: "Test Recruiter", role: "HR_LEAD" };

  await assert.rejects(service.updateUser(actor, resourceId, input), { message: "Forbidden" });
  assert.equal((await service.updateUser(admin, resourceId, input)).role, "HR_LEAD");
  record.groupId = groupId;
  await assert.rejects(service.updateUser(admin, resourceId, input), {
    message: "Chỉ đổi được vai trò khi tài khoản chưa thuộc nhóm.",
  });
  record.groupId = null;
  await assert.rejects(service.updateUser(admin, resourceId, { ...input, role: "ADMIN" }), {
    message: "Chỉ được đổi giữa Chuyên viên tuyển dụng và Trưởng nhóm tuyển dụng.",
  });
});

test("lead appointment transfers current lead work and recorded work still held by the temporary assignee", async () => {
  const admin = { ...actor, role: "ADMIN" } as User;
  const temporaryId = "3baf77be-f960-4771-bbc0-82bb21f99616";
  const successorId = "f25cbded-bc84-44ac-bc42-8156730b8285";
  const transition = {
    sourceId: actor.id,
    temporaryId,
    applicationIds: [resourceId],
    jobIds: [groupId],
    sharedJobIds: [temporaryId],
  };
  const tx = {
    $queryRaw: async () => [],
    group: {
      findUniqueOrThrow: async () => ({ leadTransition: transition }),
      update: async () => ({}),
    },
    user: {
      findFirst: async ({ where }: { where: { id: unknown } }) =>
        where.id === successorId ? { id: successorId, groupId, role: "RECRUITER" } : null,
      updateMany: async () => ({ count: 1 }),
      update: async () => ({ id: successorId }),
    },
    application: {
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: unknown }) => {
        assert.deepEqual(where.OR, [{ ownerId: actor.id }, { id: { in: transition.applicationIds }, ownerId: temporaryId }]);
        assert.deepEqual(data, { ownerId: successorId });
        return { count: 1 };
      },
    },
    job: {
      updateMany: async ({ where, data }: { where: Record<string, unknown>; data: unknown }) => {
        assert.equal(where.ownerId, actor.id);
        assert.deepEqual(where.groups, { some: { groupId }, every: { groupId } });
        assert.deepEqual(data, { ownerId: successorId });
        return { count: 1 };
      },
    },
    interview: { findMany: async () => [] },
    operation: { create: async () => ({}) },
  };
  const repo = {
    transaction: async (operation: (client: typeof tx) => unknown) => operation(tx),
  } as unknown as OrganizationRepository;
  const service = new OrganizationService(repo);
  await assert.rejects(service.appointGroupLead(actor, groupId, { successorId }), { message: "Forbidden" });
  assert.deepEqual(await service.appointGroupLead(admin, groupId, { successorId }), {
    applicationCount: 1, jobCount: 1, sharedJobCount: 1, interviewsTransferred: 0,
  });
});
