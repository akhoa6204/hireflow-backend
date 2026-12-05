import assert from "node:assert/strict";
import test from "node:test";
import bcrypt from "bcryptjs";
import { AuthService } from "../src/service/auth.service";
import type { AuthRepository } from "../src/repo/auth.repository";

test("a temporary password is consumed once without opening a normal session", async () => {
  const temporaryPassword = "fixture-temporary-password";
  const user = {
    id: "11111111-1111-4111-8111-111111111111",
    status: "ACTIVE",
    passwordHash: null,
    temporaryPasswordHash: await bcrypt.hash(temporaryPassword, 4),
    temporaryPasswordExpiresAt: new Date(Date.now() + 60_000) as Date | null,
  };
  const repository = {
    user: {
      findUnique: async () => ({ ...user }),
      updateMany: async ({
        where,
        data,
      }: {
        where: { temporaryPasswordExpiresAt: { gt: Date } };
        data: {
          temporaryPasswordExpiresAt: null;
          passwordResetTokenHash: string;
        };
      }) => {
        if (
          !user.temporaryPasswordExpiresAt ||
          user.temporaryPasswordExpiresAt <= where.temporaryPasswordExpiresAt.gt
        )
          return { count: 0 };
        Object.assign(user, data);
        return { count: 1 };
      },
    },
    transaction: () =>
      assert.fail("temporary passwords must not create sessions"),
  };
  const service = new AuthService(repository as unknown as AuthRepository);
  const request = { headers: { origin: process.env.APP_ORIGIN } };
  const credentials = {
    email: "recruiter@example.test",
    password: temporaryPassword,
  };

  const result = await service.login(credentials, request, {});
  assert.ok("passwordResetToken" in result && result.passwordResetToken);
  assert.equal(user.temporaryPasswordExpiresAt, null);
  await assert.rejects(
    () => service.login(credentials, request, {}),
    /Invalid credentials/,
  );
});
