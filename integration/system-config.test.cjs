const { test } = require("node:test");
const assert = require("node:assert/strict");
const { Test } = require("@nestjs/testing");
const request = require("supertest");
const { AppModule, configureApp } = require("../dist/main");
const { Db } = require("../dist/common/core");
const { SystemConfigService } = require("../dist/service/system-config.service");
const { IntegrationCheckService } = require("../dist/service/integration-check.service");

test("system configuration restricts roles, masks secrets and reloads committed values", async t => {
  assert.equal(new URL(process.env.DATABASE_URL).pathname, "/hireflow_test");
  const env = { GOOGLE_ENABLED: "true", GOOGLE_CLIENT_ID: "fixture-picker-client",
    GOOGLE_CLIENT_SECRET: "fixture-oauth-secret", GOOGLE_REDIRECT_URI: "http://localhost:3000/api/v1/google/callback",
    COMPANY_NAME: "Fixture Company", CLOUDINARY_CLOUD_NAME: "fixture-cloud",
    CLOUDINARY_API_KEY: "fixture-key", CLOUDINARY_API_SECRET: "fixture-old-secret" };
  for (const [key, value] of Object.entries(env)) {
    const previous = process.env[key];
    process.env[key] = value;
    t.after(() => { if (previous === undefined) delete process.env[key]; else process.env[key] = previous; });
  }
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  const app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  const db = app.get(Db);
  const config = app.get(SystemConfigService);
  const http = request(app.getHttpServer());
  t.after(async () => {
    await db.systemConfig.deleteMany({ where: { key: { in: [...Object.keys(env), "CLOUDINARY_ENABLED", "SYNC_ENABLED", "CALENDAR_SYNC_ENABLED", "GOOGLE_PICKER_PROJECT_NUMBER", "GOOGLE_PICKER_API_KEY"] } } });
    await app.close();
  });

  async function login(identity) {
    const { body } = await http.post("/api/v1/auth/login").set("Origin", process.env.APP_ORIGIN)
      .send({ email: identity + "@hireflow.test", password: "12345" }).expect(201);
    return { Authorization: "Bearer " + body.accessToken };
  }
  const admin = await login("admin");
  for (const role of ["lead1", "recruiter1"]) {
    const headers = await login(role);
    await http.get("/api/v1/system-config").set(headers).expect(403);
    await http.put("/api/v1/system-config/company").set(headers).send({ values: { COMPANY_NAME: "Invalid administrator" } }).expect(403);
    await http.post("/api/v1/system-config/smtp/test").set(headers).send({ values: {} }).expect(403);
  }
  await http.get("/api/v1/system-config").expect(401);
  const dry = await config.importEnvironment(true);
  assert.ok(dry.keys.includes("COMPANY_NAME"));
  assert.equal(await db.systemConfig.count({ where: { key: "COMPANY_NAME" } }), 0);
  await config.importEnvironment(false);
  const old = await config.snapshot();
  assert.equal(old.COMPANY_NAME, "Fixture Company");
  assert.equal(old.CLOUDINARY_API_SECRET, env.CLOUDINARY_API_SECRET);
  const masked = (await http.get("/api/v1/system-config/cloudinary").set(admin).expect(200)).body;
  assert.equal(masked.find(row => row.key === "CLOUDINARY_API_SECRET").value, null);
  assert.equal(JSON.stringify(masked).includes(env.CLOUDINARY_API_SECRET), false);

  await http.put("/api/v1/system-config/company").set(admin)
    .send({ values: { COMPANY_NAME: "", JWT_SECRET: "invalid key" } }).expect(400);
  assert.equal((await config.snapshot()).COMPANY_NAME, "Fixture Company");

  await http.put("/api/v1/system-config/company").set(admin)
    .send({ values: { COMPANY_NAME: "" } }).expect(200);
  assert.equal((await config.snapshot()).COMPANY_NAME, "");
  assert.equal(old.COMPANY_NAME, "Fixture Company");
  assert.ok(!(await config.importEnvironment(false)).keys.includes("COMPANY_NAME"));

  const checks = app.get(IntegrationCheckService);
  t.mock.method(checks, "test", async (_category, values) => ({
    ok: values.CLOUDINARY_API_SECRET === "fixture-new-secret", message: "Probe result",
  }));
  const lead = await login("lead1");
  const recruiter = await login("recruiter1");
  const pickerPath = "/api/v1/google/drive-picker-config";
  await http.get(pickerPath).expect(401);
  await http.get(pickerPath).set(recruiter).expect(403);
  await http.get(pickerPath).set(lead).expect(200, { enabled: true, picker: null });
  const pickerValues = { GOOGLE_PICKER_PROJECT_NUMBER: "123456789", GOOGLE_PICKER_API_KEY: "fixture-picker-key" };
  const pickerRows = (await http.put("/api/v1/system-config/google").set(admin)
    .send({ values: pickerValues }).expect(200)).body;
  assert.equal(pickerRows.find(row => row.key === "GOOGLE_PICKER_API_KEY").value, null);
  const storedPicker = await db.systemConfig.findUniqueOrThrow({ where: { key: "GOOGLE_PICKER_API_KEY" } });
  assert.match(storedPicker.value, /^v1\./);
  await http.get(pickerPath).set(lead).expect("Cache-Control", "no-store").expect(200, {
    enabled: true,
    picker: { clientId: env.GOOGLE_CLIENT_ID, projectNumber: "123456789", apiKey: "fixture-picker-key" },
  });
  await http.put("/api/v1/system-config/cloudinary").set(admin)
    .send({ values: { CLOUDINARY_API_SECRET: "fixture-rejected" } }).expect(400);
  assert.equal((await config.snapshot()).CLOUDINARY_API_SECRET, env.CLOUDINARY_API_SECRET);
  const updated = (await http.put("/api/v1/system-config/cloudinary").set(admin)
    .send({ values: { CLOUDINARY_API_SECRET: "fixture-new-secret" } }).expect(200)).body;
  const row = updated.find(row => row.key === "CLOUDINARY_API_SECRET");
  assert.equal(row.value, null);
  assert.ok(row.updatedAt && row.updatedBy);
  const stored = await db.systemConfig.findUniqueOrThrow({ where: { key: "CLOUDINARY_API_SECRET" } });
  assert.match(stored.value, /^v1\.[a-f0-9]{24}\.[a-f0-9]{32}\./);
  assert.equal(stored.value.includes("fixture-new-secret"), false);
  assert.equal((await config.snapshot()).CLOUDINARY_API_SECRET, "fixture-new-secret");
  await http.put("/api/v1/system-config/cloudinary").set(admin)
    .send({ values: { CLOUDINARY_API_SECRET: "" } }).expect(200);
  assert.equal((await config.snapshot()).CLOUDINARY_API_SECRET, "fixture-new-secret");
  await http.put("/api/v1/system-config/system").set(admin)
    .send({ values: { CLOUDINARY_ENABLED: false, SYNC_ENABLED: false, CALENDAR_SYNC_ENABLED: false } }).expect(200);
  assert.equal((await config.snapshot()).CLOUDINARY_ENABLED, false);
  assert.equal((await http.get("/api/v1/system-config/integrations/status").set(admin).expect(200)).body.cloudinary.enabled, false);
});
