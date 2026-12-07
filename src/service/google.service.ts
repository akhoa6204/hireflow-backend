import { Injectable } from "@nestjs/common";
import { google } from "googleapis";
import { createHash } from "node:crypto";
import { User, GoogleAccount } from "@prisma/client";
import jwt from "jsonwebtoken";
import { requireThat, encrypt, decrypt, secret, token } from "../common/core";

import { ConfigValues, inheritedConfig } from "../common/system-config-registry";
import { SystemConfigService } from "./system-config.service";
import { GoogleRepository } from "../repo/google.repository";
import { demoDocumentEnabled } from "../common/demo-document";

export const DRIVE_BACKUP_SCOPE = "https://www.googleapis.com/auth/drive.file";

const scopes = [
  "openid",
  "email",
  "https://www.googleapis.com/auth/gmail.readonly",
  "https://www.googleapis.com/auth/gmail.send",
  "https://www.googleapis.com/auth/forms.body.readonly",
  "https://www.googleapis.com/auth/forms.responses.readonly",
  "https://www.googleapis.com/auth/drive.readonly",
  "https://www.googleapis.com/auth/calendar.events.owned",
];

function oauthIdentity(values: ConfigValues) {
  return createHash("sha256").update(JSON.stringify([values.GOOGLE_CLIENT_ID, values.GOOGLE_REDIRECT_URI])).digest("hex");
}

@Injectable()
export class GoogleService {
  constructor(private readonly repository: GoogleRepository, private readonly config?: SystemConfigService) {}

  async settings() {
    return await this.config?.snapshot() ?? inheritedConfig();
  }

  client(values: ConfigValues = inheritedConfig()) {
    requireThat(!demoDocumentEnabled(), "Live Google OAuth is disabled in fixture databases", "conflict");
    requireThat(values.GOOGLE_ENABLED && values.GOOGLE_CLIENT_ID && values.GOOGLE_CLIENT_SECRET && values.GOOGLE_REDIRECT_URI,
      "Google OAuth not configured");
    return new google.auth.OAuth2(String(values.GOOGLE_CLIENT_ID), String(values.GOOGLE_CLIENT_SECRET), String(values.GOOGLE_REDIRECT_URI));
  }
  async auth(a: GoogleAccount) {
    // A background job may have loaded its account before it was disconnected.
    const current = await this.repository.googleAccount.findUnique({
      where: { id: a.id },
      include: { user: { select: { status: true } } },
    });
    requireThat(
      current?.user.status === "ACTIVE" &&
        current.status === "CONNECTED" &&
        current.refreshTokenEnc &&
        current.refreshTokenEnc === a.refreshTokenEnc,
      "Google connection unavailable",
      "conflict",
    );
    const c = this.client(await this.settings());
    c.setCredentials({
      access_token: current.accessTokenEnc ? decrypt(current.accessTokenEnc) : undefined,
      refresh_token: decrypt(current.refreshTokenEnc),
      expiry_date: current.expiresAt?.getTime(),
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

  async drivePickerConfig() {
    const values = await this.g.settings();
    if (!values.GOOGLE_ENABLED) return { enabled: false };
    return {
      enabled: true,
      picker: values.GOOGLE_PICKER_PROJECT_NUMBER || values.GOOGLE_PICKER_API_KEY ? {
        clientId: values.GOOGLE_CLIENT_ID,
        projectNumber: values.GOOGLE_PICKER_PROJECT_NUMBER,
        apiKey: values.GOOGLE_PICKER_API_KEY,
      } : null,
    };
  }

  async status(u: User) {
    const account = await this.repository.googleAccount.findUnique({
      where: { userId: u.id },
      select: { id: true, email: true, status: true, scopes: true },
    });
    const config = await this.g.settings();
    return {
      ...account,
      status: account?.status ?? "DISCONNECTED",
      mailSyncEnabled: Boolean(config.GOOGLE_ENABLED && config.SYNC_ENABLED),
      hasGroup: Boolean(u.groupId),
    };
  }

  async connect(
    u: User,

    res: any,
    returnTo?: string,
  ) {
    requireThat(
      /^[a-f0-9]{64}$/i.test(process.env.TOKEN_ENCRYPTION_KEY ?? ""),
      "Token encryption key not configured",
    );
    const settings = await this.g.settings();
    const client = this.g.client(settings);
    const backup = u.role === "HR_LEAD" && u.groupId
      ? await this.repository.group.findUnique({ where: { id: u.groupId }, select: { driveBackupEnabledAt: true } })
      : null;
    const verifier = token();
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const teamReturn = u.role === "HR_LEAD" && Boolean(u.groupId) && returnTo === "team";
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
        include_granted_scopes: false,
        prompt: "consent",
        code_challenge: challenge,
        code_challenge_method: "S256" as NonNullable<
          Parameters<typeof client.generateAuthUrl>[0]
        >["code_challenge_method"],
        scope: teamReturn || backup?.driveBackupEnabledAt ? [...scopes, DRIVE_BACKUP_SCOPE] : scopes,
        state: jwt.sign({ uid: u.id, challenge, oauth: oauthIdentity(settings), purpose: "google", returnTo: teamReturn ? "team" : undefined }, secret(), {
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
    const settings = await this.g.settings();
    requireThat(!v.oauth || v.oauth === oauthIdentity(settings), "Google OAuth đã thay đổi. Hãy kết nối lại.", "conflict");
    const c = this.g.client(settings);
    const { tokens } = await c.getToken({ code, codeVerifier: verifier }).catch(() => {
      requireThat(false, "Google không chấp nhận yêu cầu kết nối.");
    });
    requireThat(
      tokens.id_token && tokens.refresh_token,
      "Google consent incomplete",
    );
    const info = (
      await c.verifyIdToken({
        idToken: tokens.id_token,
        audience: String(settings.GOOGLE_CLIENT_ID),
      }).catch(() => { requireThat(false, "Không thể xác minh danh tính Google."); })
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
    const destination = v.returnTo === "team" && u.role === "HR_LEAD" ? "team" : "profile";
    res.redirect(`${process.env.APP_ORIGIN}/${destination}?google=connected`);
  }

  async disconnect(u: User) {
    const account = await this.repository.googleAccount.findUnique({
      where: { userId: u.id },
    });
    if (!account) return { revoked: true };

    const { id, accessTokenEnc, refreshTokenEnc } = account;
    const credentials = { id, accessTokenEnc, refreshTokenEnc };
    const disconnected = await this.repository.googleAccount.updateMany({
      where: credentials,
      data: {
        status: "DISCONNECTED",
        accessTokenEnc: null,
        refreshTokenEnc: null,
        expiresAt: null,
        scopes: [],
      },
    });
    requireThat(disconnected.count, "Google connection changed. Try again.", "conflict");

    const tokenEnc = refreshTokenEnc ?? accessTokenEnc;
    if (!tokenEnc) return { revoked: false };
    try {
      const client = this.g.client(await this.g.settings());
      await client.revokeToken(decrypt(tokenEnc));
      return { revoked: true };
    } catch {
      return { revoked: false };
    }
  }
}
