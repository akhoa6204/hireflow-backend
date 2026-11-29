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

test("form detail stays scoped to the connected account owner", async () => {
  const repo = {
    googleForm: {
      findFirst: async (args: { where: unknown; select: Record<string, unknown> }) => {
        assert.deepEqual(args.where, { id: resourceId, googleAccount: { userId: actor.id } });
        assert.equal(args.select.googleAccount, undefined);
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
