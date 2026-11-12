import { Injectable } from "@nestjs/common";
import { google } from "googleapis";
import { createHash } from "node:crypto";
import { User, GoogleAccount } from "@prisma/client";
import jwt from "jsonwebtoken";
import { requireThat, encrypt, decrypt, secret, token } from "../common/core";

import { GoogleRepository } from "../repo/google.repository";
import { demoDocumentEnabled } from "../common/demo-document";

const scopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/forms.body.readonly",
  "https://www.googleapis.com/auth/forms.responses.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/calendar.events",
];

@Injectable()
export class GoogleService {
  constructor(private readonly repository: GoogleRepository) {}
  client() {
    requireThat(
      !demoDocumentEnabled(),
      "Live Google OAuth is disabled in fixture databases",
      "conflict",
    );
    requireThat(
      process.env.GOOGLE_CLIENT_ID &&
        process.env.GOOGLE_CLIENT_SECRET &&
        process.env.GOOGLE_REDIRECT_URI,
      "Google OAuth not configured",
    );
    return new google.auth.OAuth2(
      process.env.GOOGLE_CLIENT_ID,
      process.env.GOOGLE_CLIENT_SECRET,
      process.env.GOOGLE_REDIRECT_URI,
    );
  }
  async auth(a: GoogleAccount) {
    const active = await this.repository.user.findUnique({
      where: { id: a.userId },
    });
    requireThat(
      active?.status === "ACTIVE" &&
        a.status === "CONNECTED" &&
        a.refreshTokenEnc,
      "Google connection unavailable",
      "conflict",
    );
    const c = this.client();
    c.setCredentials({
      access_token: a.accessTokenEnc ? decrypt(a.accessTokenEnc) : undefined,
      refresh_token: decrypt(a.refreshTokenEnc),
      expiry_date: a.expiresAt?.getTime(),
    });
    return c;
  }
  async own(u: User) {
    const a = await this.repository.googleAccount.findUnique({
      where: { userId: u.id },
    });
    requireThat(a, "Connect Google first", "conflict");
    return a;
  }

  async recordAuthorizationFailure(account: GoogleAccount, error: unknown) {
    const response = (
      error as {
        response?: { status?: number; data?: { error?: unknown } };
      } | null
    )?.response;
    const rejected =
      response?.status === 401 || response?.data?.error === "invalid_grant";
    if (!rejected) return false;

    await this.repository.googleAccount.updateMany({
      where: {
        id: account.id,
        status: "CONNECTED",
        refreshTokenEnc: account.refreshTokenEnc,
      },
      data: { status: "ERROR" },
    });
    return true;
  }
}

@Injectable()
export class GoogleServiceHttp {
  constructor(
    private readonly repository: GoogleRepository,
    private g: GoogleService,
  ) {}

  async status(u: User) {
    const account = await this.repository.googleAccount.findUnique({
      where: { userId: u.id },
      select: { id: true, email: true, status: true, scopes: true },
    });
    return {
      ...account,
      status: account?.status ?? "DISCONNECTED",
      mailSyncEnabled: process.env.SYNC_ENABLED === "true",
      hasGroup: Boolean(u.groupId),
    };
  }

  connect(
    u: User,

    res: any,
  ) {
    requireThat(
      /^[a-f0-9]{64}$/i.test(process.env.TOKEN_ENCRYPTION_KEY ?? ""),
      "Token encryption key not configured",
    );
    const client = this.g.client();
    const verifier = token();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    res.cookie("hf_google_state", verifier, {
      httpOnly: true,
      sameSite: "lax",
      secure: process.env.NODE_ENV === "production",
      maxAge: 600000,
      path: "/api/v1/google/callback",
    });
    return {
      url: client.generateAuthUrl({
        access_type: "offline",
        prompt: "consent",
        code_challenge: challenge,
        code_challenge_method: "S256" as NonNullable<
          Parameters<typeof client.generateAuthUrl>[0]
        >["code_challenge_method"],
        scope: scopes,
        state: jwt.sign({ uid: u.id, challenge, purpose: "google" }, secret(), {
          expiresIn: "10m",
          audience: "google-connect",
        }),
      }),
    };
  }

  async callback(
    code: string,

    state: string,

    res: any,
  ) {
    let v: any;
    try {
      v = jwt.verify(state, secret(), {
        algorithms: ["HS256"],
        audience: "google-connect",
      });
    } catch {
      requireThat(false, "Invalid OAuth state");
    }
    const verifier = res.req.cookies?.hf_google_state;
    requireThat(
      v.purpose === "google" &&
        typeof verifier === "string" &&
        /^[a-f0-9]{64}$/.test(verifier) &&
        v.challenge ===
          createHash("sha256").update(verifier).digest("base64url") &&
        code,
      "Invalid OAuth state",
    );
    res.clearCookie("hf_google_state", { path: "/api/v1/google/callback" });
    const u = await this.repository.user.findUnique({ where: { id: v.uid } });
    requireThat(
      u?.status === "ACTIVE" && u.role !== "ADMIN",
      "Inactive user",
      "forbidden",
    );
    const c = this.g.client();
    const { tokens } = await c.getToken({ code, codeVerifier: verifier });
    requireThat(
      tokens.id_token && tokens.refresh_token,
      "Google consent incomplete",
    );
    const info = (
      await c.verifyIdToken({
        idToken: tokens.id_token,
        audience: process.env.GOOGLE_CLIENT_ID,
      })
    ).getPayload();
    requireThat(
      info?.email && info.email_verified,
      "Google email not verified",
    );
    const old = await this.repository.googleAccount.findUnique({
      where: { userId: u.id },
    });
    requireThat(
      !old || old.googleSubject === info.sub,
      "Disconnect/migrate existing Google identity first",
      "conflict",
    );
    const data = {
      googleSubject: info.sub,
      email: info.email,
      accessTokenEnc: tokens.access_token ? encrypt(tokens.access_token) : null,
      refreshTokenEnc: encrypt(tokens.refresh_token),
      expiresAt: tokens.expiry_date ? new Date(tokens.expiry_date) : null,
      scopes: (tokens.scope || "").split(" ").filter(Boolean),
      status: "CONNECTED" as const,
    };
    await this.repository.googleAccount.upsert({
      where: { userId: u.id },
      create: { ...data, userId: u.id },
      update: data,
    });
    res.redirect(`${process.env.APP_ORIGIN}/profile?google=connected`);
  }

  async disconnect(u: User) {
    const a = await this.g.own(u);
    await this.repository.googleAccount.update({
      where: { id: a.id },
      data: { status: "DISCONNECTED" },
    });
    let revoked = false;
    try {
      if (a.refreshTokenEnc)
        await this.g.client().revokeToken(decrypt(a.refreshTokenEnc));
      revoked = true;
    } catch {}
    if (revoked)
      await this.repository.googleAccount.update({
        where: { id: a.id },
        data: { accessTokenEnc: null, refreshTokenEnc: null },
      });
    return { revoked };
  }
}
