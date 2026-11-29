require("dotenv/config");
const { PrismaClient } = require("@prisma/client");
const { google } = require("googleapis");
const nodemailer = require("nodemailer");
const { decrypt } = require("../dist/common/core");

async function main() {
  if (process.env.RUN_LIVE_PROVIDER_SMOKE !== "1") throw new Error("Explicit live test opt-in required");
  const db = new PrismaClient();
  try {
    const result = {};
    const check = async (name, run) => {
      if (!run) { result[name] = "BLOCKED: configuration missing"; return; }
      try { await run(); result[name] = "PASS"; } catch { result[name] = "FAILED"; }
    };
    const email = process.env.SMOKE_TEST_USER_EMAIL?.trim().toLowerCase();
    const actor = email ? await db.user.findUnique({ where: { email }, include: { google: true } }) : null;
    const profile = actor?.google;
    const fixture = profile?.googleSubject.startsWith("demo-fixture-");
    const ready = actor?.status === "ACTIVE" && profile?.status === "CONNECTED" && Boolean(profile.refreshTokenEnc) && !fixture &&
      Boolean(process.env.GOOGLE_CLIENT_ID && process.env.GOOGLE_CLIENT_SECRET && process.env.GOOGLE_REDIRECT_URI) &&
      /^[a-f0-9]{64}$/i.test(process.env.TOKEN_ENCRYPTION_KEY || "");
    let auth;
    await check("googleOAuthRefresh", ready ? async () => {
      const client = new google.auth.OAuth2(process.env.GOOGLE_CLIENT_ID, process.env.GOOGLE_CLIENT_SECRET, process.env.GOOGLE_REDIRECT_URI);
      client.setCredentials({ refresh_token: decrypt(profile.refreshTokenEnc) });
      const { token } = await client.getAccessToken();
      if (!token) throw new Error("No access token");
      auth = client;
    } : undefined);
    await check("gmailRead", auth ? () => google.gmail({ version: "v1", auth }).users.getProfile({ userId: "me" }) : undefined);
    await check("formsRead", auth && process.env.SMOKE_FORM_ID ? () => google.forms({ version: "v1", auth }).forms.get({ formId: process.env.SMOKE_FORM_ID }) : undefined);
    await check("driveMetadata", auth && process.env.SMOKE_DRIVE_FILE_ID ? () => google.drive({ version: "v3", auth }).files.get({ fileId: process.env.SMOKE_DRIVE_FILE_ID, fields: "id,size,mimeType" }) : undefined);
    await check("calendarRead", auth ? () => google.calendar({ version: "v3", auth }).events.list({ calendarId: "primary", maxResults: 1, fields: "items(id)" }) : undefined);
    await check("smtpHandshake", process.env.SMOKE_SMTP_HANDSHAKE === "1" && process.env.SMTP_HOST ? async () => {
      const transport = nodemailer.createTransport({
        host: process.env.SMTP_HOST, port: Number(process.env.SMTP_PORT || 587), secure: process.env.SMTP_PORT === "465",
        connectionTimeout: 10_000, greetingTimeout: 10_000, socketTimeout: 15_000,
        auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
      });
      try { await transport.verify(); } finally { transport.close(); }
    } : undefined);
    console.log(JSON.stringify(result, null, 2));
    if (Object.values(result).some(value => value === "FAILED")) process.exitCode = 1;
  } finally {
    await db.$disconnect();
  }
}

main().catch(() => { console.error("Smoke test could not start. Check configuration and explicit opt-in."); process.exitCode = 1; });
