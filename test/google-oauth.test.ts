import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { google } from "googleapis";
import { decrypt, encrypt } from "../src/common/core";
import { GoogleRepository } from "../src/repo/google.repository";
import { GoogleService, GoogleServiceHttp } from "../src/service/google.service";
import type { GoogleAccount, User } from "@prisma/client";

test("Google OAuth binds PKCE to state and stores tokens from a mocked callback", async (t) => {
  for (const [key, value] of Object.entries({
    GOOGLE_CLIENT_ID: "fixture-client",
    GOOGLE_CLIENT_SECRET: "fixture-secret",
    GOOGLE_REDIRECT_URI: "https://api.example.test/api/v1/google/callback",
    JWT_SECRET: "fixture-only-google-oauth-state-signing-secret",
    TOKEN_ENCRYPTION_KEY: "a".repeat(64),
    APP_ORIGIN: "https://app.example.test",
    HIREFLOW_DEMO_SEED: "0",
  })) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
  }

  const user = { id: "fixture-user", status: "ACTIVE", role: "RECRUITER" } as User;
  let savedRefreshToken: string | undefined;
  const repository = {
    user: { findUnique: async () => user },
    googleAccount: {
      findUnique: async () => null,
      upsert: async ({ create }: { create: { refreshTokenEnc: string } }) => {
        savedRefreshToken = create.refreshTokenEnc;
      },
    },
  } as unknown as GoogleRepository;
  const service = new GoogleServiceHttp(repository, new GoogleService(repository));

  let verifier = "";
  const connect = await service.connect(user, {
    cookie: (name: string, value: string) => {
      assert.equal(name, "hf_google_state");
      verifier = value;
    },
  });
  const authorization = new URL(connect.url);
  const scopes = authorization.searchParams.get("scope")?.split(" ");
  assert.ok(scopes?.includes("https://www.googleapis.com/auth/calendar.events.owned"));
  assert.ok(!scopes?.includes("https://www.googleapis.com/auth/calendar.events"));
  assert.ok(scopes?.includes("https://www.googleapis.com/auth/gmail.readonly"));
  assert.equal(authorization.origin, "https://accounts.google.com");
  assert.equal(authorization.searchParams.get("code_challenge_method"), "S256");
  assert.equal(authorization.searchParams.get("code_challenge"), createHash("sha256").update(verifier).digest("base64url"));

  t.mock.method(google.auth.OAuth2.prototype, "getToken", async (input) => {
    assert.deepEqual(input, { code: "fixture-code", codeVerifier: verifier });
    return { tokens: { id_token: "fixture-id", refresh_token: "fixture-refresh" } };
  });
  t.mock.method(google.auth.OAuth2.prototype, "verifyIdToken", async () => ({
    getPayload: () => ({ sub: "fixture-google-id", email: "google@example.test", email_verified: true }),
  }));
  const state = authorization.searchParams.get("state")!;
  await assert.rejects(service.callback("fixture-code", state, { req: { cookies: { hf_google_state: "b".repeat(64) } } }), /Invalid OAuth state/);
  let redirect = "";
  await service.callback("fixture-code", state, {
    req: { cookies: { hf_google_state: verifier } },
    clearCookie: () => {},
    redirect: (url: string) => { redirect = url; },
  });
  assert.ok(savedRefreshToken);
  assert.equal(decrypt(savedRefreshToken), "fixture-refresh");
  assert.equal(redirect, "https://app.example.test/profile?google=connected");
});


test("disconnect removes local token material even if Google revocation fails", async (t) => {
  const previousKey = process.env.TOKEN_ENCRYPTION_KEY;
  process.env.TOKEN_ENCRYPTION_KEY = "b".repeat(64);
  t.after(() => {
    if (previousKey === undefined) delete process.env.TOKEN_ENCRYPTION_KEY;
    else process.env.TOKEN_ENCRYPTION_KEY = previousKey;
  });

  const actor = { id: "fixture-user" } as User;
  const account = {
    id: "fixture-account",
    userId: actor.id,
    status: "CONNECTED",
    refreshTokenEnc: encrypt("fixture-refresh"),
    accessTokenEnc: encrypt("fixture-access"),
  } as GoogleAccount;
  const writes: unknown[] = [];
  const revokeCalls: string[] = [];
  const repository = {
    googleAccount: {
      findUnique: async ({ where }: { where: { userId: string } }) => {
        assert.equal(where.userId, actor.id);
        return account;
      },
      updateMany: async (args: unknown) => {
        writes.push(args);
        return { count: 1 };
      },
    },
  } as unknown as GoogleRepository;
  const googleService = new GoogleService(repository);
  const client = new google.auth.OAuth2();
  t.mock.method(googleService, "client", () => client);
  t.mock.method(client, "revokeToken", async (token: string) => {
    assert.equal(writes.length, revokeCalls.length + 1);
    revokeCalls.push(token);
    throw new Error("Provider unavailable");
  });
  const service = new GoogleServiceHttp(repository, googleService);

  assert.deepEqual(await service.disconnect(actor), { revoked: false });
  assert.deepEqual(revokeCalls, ["fixture-refresh"]);
  assert.deepEqual(writes[0], {
    where: {
      id: account.id,
      refreshTokenEnc: account.refreshTokenEnc,
      accessTokenEnc: account.accessTokenEnc,
    },
    data: {
      status: "DISCONNECTED",
      accessTokenEnc: null,
      refreshTokenEnc: null,
      expiresAt: null,
      scopes: [],
    },
  });
});

test("a stale background account cannot authenticate after disconnect", async () => {
  const stale = { id: "account", refreshTokenEnc: "stale", status: "CONNECTED" } as GoogleAccount;
  const repository = {
    googleAccount: {
      findUnique: async () => ({ ...stale, status: "DISCONNECTED", refreshTokenEnc: null, user: { status: "ACTIVE" } }),
    },
  } as unknown as GoogleRepository;
  await assert.rejects(new GoogleService(repository).auth(stale), /Google connection unavailable/);
});
