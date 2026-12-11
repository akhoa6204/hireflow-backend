import assert from "node:assert/strict";
import test from "node:test";
import type { User } from "@prisma/client";
import * as communication from "../src/service/communication.service";

test("inbox summary only counts the caller's own intakes and mailbox, per Vietnam day", async () => {
  const user = { id: "fbbe4d1b-85e5-4095-8f62-1673d5de5059", role: "RECRUITER" } as User;
  const calls: { model: string; where: any }[] = [];
  const counter = (model: string) => ({
    count: async (args: { where: unknown }) => {
      calls.push({ model, where: args.where });
      return 2;
    },
  });
  const repository = { intake: counter("intake"), emailMessage: counter("emailMessage") };
  const Service = Object.values(communication).find(
    (value) => typeof value === "function" && "intakeSummary" in (value as { prototype: object }).prototype,
  ) as unknown as new (...args: unknown[]) => { intakeSummary(u: User, now?: Date): Promise<Record<string, number>> };
  const service = Object.create(Service.prototype);
  service.repository = repository;
  const result = await service.intakeSummary(user, new Date("2026-12-10T18:30:00Z"));
  assert.deepEqual(result, { pending: 2, importedToday: 2, inboundToday: 2 });
  const today = new Date("2026-12-10T17:00:00.000Z");
  assert.equal(calls[0].where.sourceOwnerId, user.id);
  assert.deepEqual(calls[1].where, { sourceOwnerId: user.id, status: "IMPORTED", updatedAt: { gte: today } });
  assert.deepEqual(calls[2].where, { googleAccount: { userId: user.id }, direction: "INBOUND", receivedAt: { gte: today } });
});
