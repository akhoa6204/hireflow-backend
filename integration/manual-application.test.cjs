const { test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Writable } = require("node:stream");
const { PrismaClient } = require("@prisma/client");
const { Test } = require("@nestjs/testing");
const request = require("supertest");
const { v2: cloud } = require("cloudinary");
const { SystemConfigService } = require("../dist/service/system-config.service");
const { inheritedConfig } = require("../dist/common/system-config-registry");
const { demoDocument } = require("../dist/common/demo-document");
const { AppModule, configureApp } = require("../dist/main");

test("manual intake records channel, owner, notes and optional CV, and enforces access and deduplication", async (t) => {
  assert.equal(new URL(process.env.DATABASE_URL).pathname, "/hireflow_test");
  const db = new PrismaClient();
  const config = {
    ...inheritedConfig(),
    CLOUDINARY_ENABLED: true,
    CLOUDINARY_CLOUD_NAME: "test-manual-cv",
    CLOUDINARY_API_KEY: "fixture-key",
    CLOUDINARY_API_SECRET: "fixture-secret",
  };
  const module = await Test.createTestingModule({ imports: [AppModule] })
    .overrideProvider(SystemConfigService).useValue({ snapshot: async () => config }).compile();
  const app = module.createNestApplication({ logger: false });
  const emails = [`manual-${randomUUID()}@example.test`, `manual-${randomUUID()}@example.test`];
  t.after(async () => {
    const candidates = await db.candidate.findMany({ where: { normalizedEmail: { in: emails } }, include: { applications: true } });
    const applicationId = { in: candidates.flatMap(person => person.applications.map(row => row.id)) };
    await db.$transaction([
      db.document.deleteMany({ where: { applicationId } }),
      db.intake.deleteMany({ where: { applicationId } }),
      db.statusHistory.deleteMany({ where: { applicationId } }),
      db.application.deleteMany({ where: { id: applicationId } }),
      db.candidate.deleteMany({ where: { normalizedEmail: { in: emails } } }),
    ]);
    await app.close();
    await db.$disconnect();
  });
  configureApp(app);
  await app.init();
  const http = request(app.getHttpServer());
  async function login(name) {
    const result = await http.post("/api/v1/auth/login").set("Origin", process.env.APP_ORIGIN)
      .send({ email: name + "@hireflow.test", password: "12345" }).expect(201);
    return { Authorization: `Bearer ${result.body.accessToken}` };
  }
  const recruiter = await login("recruiter1");
  const lead = await login("lead1");
  const outsider = await login("recruiter6");
  const admin = await login("admin");
  const actor = (await http.get("/api/v1/me").set(recruiter).expect(200)).body;
  const group = await db.jobGroup.findFirstOrThrow({
    where: { groupId: actor.groupId, active: true, job: { status: "OPEN" } },
  });
  const input = { jobGroupId: group.id, fullName: "Ứng viên thử nghiệm", email: emails[0], source: "ZALO", note: "Đã trao đổi qua Zalo." };
  const create = (headers, data) => http.post("/api/v1/applications").set(headers).send(data);
  await create(admin, input).expect(403);
  await create(outsider, input).expect(403);
  await create(recruiter, { ...input, email: "invalid" }).expect(400);
  await create(recruiter, { ...input, source: "GMAIL" }).expect(400);
  const attempts = await Promise.all([create(recruiter, input), create(recruiter, { ...input, email: emails[0].toUpperCase() })]);
  assert.deepEqual(attempts.map(row => row.status).sort(), [201, 409]);
  const id = attempts.find(row => row.status === 201).body.id;
  const detail = (await http.get("/api/v1/applications/" + id).set(lead).expect(200)).body;
  assert.equal(detail.ownerId, actor.id);
  assert.equal(detail.status, "SCREENING");
  assert.equal(detail.intakes[0].source, "ZALO");
  assert.equal(detail.intakes[0].manualNote, input.note);
  assert.equal(detail.documents.length, 0);
  assert.equal(detail.histories[0].to, "SCREENING");

  const multipart = () => {
    const call = http.post("/api/v1/applications").set(lead);
    for (const [key, value] of Object.entries({ ...input, email: emails[1], source: "FACEBOOK", phone: "0900000000", skills: "TypeScript, PostgreSQL", level: "Mid" })) call.field(key, value);
    return call;
  };
  await multipart().attach("cv", Buffer.from("invalid"), "cv.pdf").expect(400);
  t.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://api.cloudinary.com/v1_1/test-manual-cv/config?settings=true");
    return Response.json({ settings: { folder_mode: "dynamic" } });
  });
  t.mock.method(cloud.uploader, "upload_stream", (options, done) => {
    assert.equal(options.type, "authenticated");
    assert.equal(options.cloud_name, config.CLOUDINARY_CLOUD_NAME);
    return new Writable({ write(_chunk, _encoding, callback) { callback(); }, final(callback) { done(undefined, { public_id: options.public_id }); callback(); } });
  });
  const file = demoDocument(1, 1);
  const created = await multipart().attach("cv", file, "cv.pdf").expect(201);
  const withCv = (await http.get("/api/v1/applications/" + created.body.id).set(lead).expect(200)).body;
  assert.equal(withCv.intakes[0].source, "FACEBOOK");
  assert.equal(withCv.candidate.phone, "0900000000");
  assert.deepEqual(withCv.skills, ["TypeScript", "PostgreSQL"]);
  assert.equal(withCv.level, "Mid");
  assert.equal(withCv.documents[0].fileName, "cv.pdf");
  const destroy = t.mock.method(cloud.uploader, "destroy", async () => ({ result: "ok" }));
  await multipart().attach("cv", file, "cv.pdf").expect(409);
  assert.equal(destroy.mock.callCount(), 1);
});
