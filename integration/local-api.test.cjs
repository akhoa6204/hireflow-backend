const { before, after, test } = require("node:test");
const assert = require("node:assert/strict");
const { createHash, randomBytes, randomUUID } = require("node:crypto");
const { Prisma, PrismaClient } = require("@prisma/client");
const { Test } = require("@nestjs/testing");
const request = require("supertest");
const bcrypt = require("bcryptjs");
const { AppModule, configureApp } = require("../dist/main");

assert.equal(new URL(process.env.DATABASE_URL).pathname, "/hireflow_test");
assert.equal(process.env.NODE_ENV, "test");
assert.equal(process.env.SYNC_ENABLED, "false");
const db = new PrismaClient();
const ids = new Map();
const tokens = new Map();
const cookies = new Map();
const identities = ["admin", "lead1", "lead2", ...Array.from({ length: 10 }, (_, index) => "recruiter" + (index + 1))];
let app;
let http;
const origin = process.env.APP_ORIGIN;

before(async () => {
  const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
  app = module.createNestApplication({ logger: false });
  configureApp(app);
  await app.init();
  http = request(app.getHttpServer());
});

after(async () => {
  await app?.close();
  await db.$disconnect();
});

const login = (identity, password = "12345") => http.post("/api/v1/auth/login")
  .set("Origin", origin).send({ email: identity + "@hireflow.test", password });
const get = (identity, path) => http.get("/api/v1" + path).set("Authorization", "Bearer " + tokens.get(identity));
const post = (identity, path) => http.post("/api/v1" + path).set("Authorization", "Bearer " + tokens.get(identity));

test("all 13 seeded accounts can log in and receive the correct role and group", async () => {
  for (const name of identities) {
    const session = await login(name).expect(201);
    assert.equal(typeof session.body.accessToken, "string");
    assert.match(session.headers["set-cookie"][0], /HttpOnly/i);
    assert.match(session.headers["set-cookie"][0], /SameSite=Strict/i);
    tokens.set(name, session.body.accessToken);
    cookies.set(name, session.headers["set-cookie"][0].split(";")[0]);
    const profile = (await get(name, "/me").expect(200)).body;
    ids.set(name, profile.id);
    assert.equal(profile.role, name === "admin" ? "ADMIN" : name.startsWith("lead") ? "HR_LEAD" : "RECRUITER");
    assert.equal(profile.status, "ACTIVE");
    assert.equal(profile.passwordHash, undefined);
  }
  assert.equal((await get("admin", "/me")).body.groupId, null);
  assert.equal((await get("lead1", "/me")).body.groupId, (await get("recruiter5", "/me")).body.groupId);
  assert.equal((await get("lead2", "/me")).body.groupId, (await get("recruiter10", "/me")).body.groupId);
  await login("admin", "wrong").expect(401);
  const document = await db.document.findFirstOrThrow();
  await get("admin", "/documents/" + document.id + "/download").expect(403);
});

test("user profile updates cannot change an existing role", async () => {
  const user = await db.user.findUniqueOrThrow({ where: { id: ids.get("recruiter1") } });
  const edit = (identity, body) => http.patch("/api/v1/users/" + user.id)
    .set("Authorization", "Bearer " + tokens.get(identity)).send(body);
  await edit("recruiter1", { fullName: user.fullName }).expect(403);
  await edit("admin", { fullName: user.fullName, role: "ADMIN" }).expect(409);
  const updated = await edit("admin", { fullName: user.fullName }).expect(200);
  assert.equal(updated.body.role, "RECRUITER");
  assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).role, "RECRUITER");
});

test("refresh rotates the cookie and logout revokes the current access session", async () => {
  const cookie = cookies.get("admin");
  const access = tokens.get("admin");
  await http.post("/api/v1/auth/refresh").set("Origin", "http://untrusted.test").set("Cookie", cookie).expect(403);
  const renewed = await http.post("/api/v1/auth/refresh").set("Origin", origin).set("Cookie", cookie).expect(201);
  assert.notEqual(renewed.headers["set-cookie"][0].split(";")[0], cookie);
  await http.get("/api/v1/me").set("Authorization", "Bearer " + access).expect(401);
  await http.post("/api/v1/auth/refresh").set("Origin", origin).set("Cookie", cookie).expect(401);
  await http.post("/api/v1/auth/logout").set("Origin", origin)
    .set("Cookie", renewed.headers["set-cookie"][0].split(";")[0]).expect(201);
  await http.get("/api/v1/me").set("Authorization", "Bearer " + renewed.body.accessToken).expect(401);
});

test("admin and cross-group resources are denied and private Form and mailbox ownership is enforced", async () => {
  await http.get("/api/v1/jobs").expect(401);
  await get("recruiter1", "/reports/accounts").expect(403);
  await get("recruiter1", "/users/" + ids.get("recruiter2")).expect(403);
  await get("lead1", "/users/" + ids.get("recruiter6")).expect(404);
  await get("lead2", "/users/" + ids.get("recruiter6")).expect(200);
  const own = await db.googleForm.findFirstOrThrow({ where: { googleAccount: { userId: ids.get("recruiter1") } } });
  const response = await get("recruiter1", "/forms/" + own.id).expect(200);
  assert.equal(response.body.googleAccount, undefined);
  await get("recruiter6", "/forms/" + own.id).expect(404);
  const mail = await db.emailMessage.findFirstOrThrow({ include: { googleAccount: true } });
  await get("lead1", "/inbox/messages/" + mail.id).expect(404);
  const owner = identities.find(identity => ids.get(identity) === mail.googleAccount.userId);
  const thread = await get(owner, "/inbox/messages/" + mail.id).expect(200);
  assert.ok(thread.body.thread.every(item => item.googleAccountId === undefined));
});

test("HR Lead receives only sanitized Form statuses for their group", async () => {
  const catalog = await get("lead1", "/forms/team").expect(200);
  assert.equal(catalog.body.length, 5);
  assert.ok(catalog.body.every(form => form.fieldMapping === undefined && form.externalId === undefined &&
    form.googleAccount.accessTokenEnc === undefined && typeof form.googleAccount.user.fullName === "string"));
  await get("recruiter1", "/forms/team").expect(403);
});

test("PDF and DOCX fixtures load through protected document API; other group cannot read them", async () => {
  const docs = await db.document.findMany({
    where: { application: { ownerId: ids.get("recruiter6") } }, include: { application: true }, orderBy: { version: "desc" },
  });
  const pdf = docs.find(doc => doc.mimeType === "application/pdf");
  const docx = docs.find(doc => doc.fileName.endsWith(".docx"));
  assert.ok(pdf && docx);
  await get("recruiter1", "/documents/" + pdf.id + "/download").expect(404);
  const response = await get("recruiter6", "/documents/" + pdf.id + "/download?preview=true").expect(200);
  assert.match(response.headers["content-type"], /^application\/pdf/);
  assert.match(response.headers["content-disposition"], /^inline/);
  assert.equal(response.headers["cache-control"], "private, no-store");
  await get("recruiter6", "/documents/" + docx.id + "/download?preview=true").expect(400);
  const download = await get("recruiter6", "/documents/" + docx.id + "/download").expect(200);
  assert.match(download.headers["content-disposition"], /^attachment/);
});

test("PostgreSQL rejects duplicate candidate/job keys and rolls back a transaction", async () => {
  const application = await db.application.findFirstOrThrow();
  await assert.rejects(db.application.create({ data: {
    candidateId: application.candidateId, jobId: application.jobId,
    jobGroupId: application.jobGroupId, ownerId: application.ownerId,
  } }), { code: "P2002" });
  const key = randomUUID();
  await assert.rejects(db.$transaction(async tx => {
    await tx.group.create({ data: { id: key, name: "rollback-fixture-" + key } });
    throw new Error("rollback sentinel");
  }), /rollback sentinel/);
  assert.equal(await db.group.count({ where: { id: key } }), 0);
});

test("expired invitation is rejected and a valid token is consumed exactly once", async () => {
  const user = await db.user.create({ data: {
    email: `isolated-invite-${randomUUID()}@hireflow.test`, fullName: "Disposable invite account",
    role: "RECRUITER", status: "INVITED",
  } });
  try {
    const makeInvite = async offset => {
      const raw = randomBytes(32).toString("hex");
      await db.invitation.create({ data: {
        userId: user.id, tokenHash: createHash("sha256").update(raw).digest("hex"),
        expiresAt: new Date(Date.now() + offset),
      } });
      return raw;
    };
    const activate = token => http.post("/api/v1/auth/accept-invite").send({ token, password: "integration-active-password" });
    await activate(await makeInvite(-1000)).expect(400);
    const token = await makeInvite(60_000);
    await activate(token).expect(201);
    await activate(token).expect(400);
    assert.equal((await db.user.findUniqueOrThrow({ where: { id: user.id } })).status, "ACTIVE");
  } finally {
    await db.invitation.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
});

test("over-allocation, cross-group membership and cross-owner stage updates fail", async () => {
  const job = await db.job.findFirstOrThrow({ where: { code: "HF-DEMO-001" }, include: { groups: true } });
  const first = await db.user.findUniqueOrThrow({ where: { id: ids.get("lead1") } });
  const availablePath = "/jobs/" + job.id + "/available-groups";
  const available = await get("lead1", availablePath).expect(200);
  const activeGroupIds = job.groups.filter(group => group.active).map(group => group.groupId);
  const expectedGroups = await db.group.findMany({
    where: { id: { notIn: activeGroupIds } },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  assert.deepEqual(available.body, expectedGroups);
  await get("lead2", availablePath).expect(403);
  await http.put("/api/v1/jobs/" + job.id + "/groups/" + first.groupId)
    .set("Authorization", "Bearer " + tokens.get("lead1")).send({ quota: 1, addOnly: true }).expect(409);
  await http.put("/api/v1/jobs/" + job.id + "/groups/" + first.groupId)
    .set("Authorization", "Bearer " + tokens.get("lead1")).send({ quota: 8 }).expect(409);
  await http.put("/api/v1/groups/" + first.groupId + "/members/" + ids.get("recruiter6"))
    .set("Authorization", "Bearer " + tokens.get("lead1")).expect(409);
  const app = await db.application.findFirstOrThrow({ where: { ownerId: ids.get("recruiter1"), status: "SCREENING" } });
  await post("recruiter2", "/applications/" + app.id + "/transition").send({ to: "INTERVIEW" }).expect(403);
});

test("template data returned to a recruiter consists of Group and own Personal templates only", async () => {
  const response = await get("recruiter1", "/templates").expect(200);
  const { groupId } = (await get("recruiter1", "/me")).body;
  assert.equal(response.body.filter(template => template.scope === "PERSONAL").length, 2);
  assert.equal(response.body.filter(template => template.scope === "GROUP").length, 9);
  for (const template of response.body) {
    if (template.scope === "GROUP") assert.equal(template.groupId, groupId);
    else assert.equal(template.creatorId, ids.get("recruiter1"));
  }
});

test("recruitment reports scope job and date filters to the caller's Group", async () => {
  const job = await db.job.findFirstOrThrow({ where: { code: "HF-DEMO-001" } });
  const lead = await db.user.findUniqueOrThrow({ where: { id: ids.get("lead1") } });
  const expected = await db.application.count({ where: { jobId: job.id, jobGroup: { groupId: lead.groupId } } });
  const report = await get("lead1", "/reports/recruitment?jobId=" + job.id).expect(200);
  assert.equal(report.body.pipeline.reduce((total, item) => total + item._count._all, 0), expected);
  const owners = await db.user.findMany({
    where: { id: { in: report.body.owners.map(owner => owner.ownerId) } },
    select: { id: true, fullName: true },
  });
  const names = new Map(owners.map(owner => [owner.id, owner.fullName]));
  for (const owner of report.body.owners) {
    assert.equal(owner.ownerName, names.get(owner.ownerId));
  }
  assert.ok(report.body.groups.every(group => group.job.id === job.id));
  const filtered = await get("lead1", "/reports/recruitment?from=2090-01-01T00:00:00Z").expect(200);
  assert.deepEqual(filtered.body.pipeline, []);
  assert.deepEqual(filtered.body.sources, []);
});

test("concurrent hires contend for one remaining group seat without closing the Job", async () => {
  const [lead, recruiter] = await Promise.all([db.user.findUniqueOrThrow({ where: { id: ids.get("lead1") } }), db.user.findUniqueOrThrow({ where: { id: ids.get("recruiter1") } })]);
  const key = randomUUID();
  const candidates = [0, 1].map(index => ({ id: randomUUID(), normalizedEmail: `isolated-hire-${key}-${index}@hireflow.test`, fullName: `Fictional applicant ${index + 1}` }));
  let job;
  let allocation;
  try {
    job = await db.job.create({ data: {
      code: `TEST-${key}`, title: "Disposable quota test", department: "Test", description: "Test fixture",
      level: "Test", headcount: 1, skills: [], status: "OPEN", ownerId: lead.id,
    } });
    allocation = await db.jobGroup.create({ data: { jobId: job.id, groupId: lead.groupId, quota: 1 } });
    await db.candidate.createMany({ data: candidates });
    const applications = await Promise.all(candidates.map(candidate => db.application.create({ data: {
      candidateId: candidate.id, jobId: job.id, jobGroupId: allocation.id, ownerId: recruiter.id, status: "OFFER",
    } })));
    const results = await Promise.all(applications.map(app => post("lead1", "/applications/" + app.id + "/transition")
      .send({ to: "HIRED", reason: "Fixture: written offer acceptance confirmed" })));
    assert.deepEqual(results.map(result => result.status).sort(), [201, 409]);
    assert.equal(await db.application.count({ where: { jobId: job.id, status: "HIRED" } }), 1);
    assert.equal((await db.job.findUniqueOrThrow({ where: { id: job.id } })).status, "OPEN");
  } finally {
    if (job) {
      await db.statusHistory.deleteMany({ where: { application: { jobId: job.id } } });
      await db.application.deleteMany({ where: { jobId: job.id } });
      if (allocation) await db.jobGroup.delete({ where: { id: allocation.id } });
      await db.job.delete({ where: { id: job.id } });
    }
    await db.candidate.deleteMany({ where: { id: { in: candidates.map(candidate => candidate.id) } } });
  }
});

test("Talent reinvitation requires consent, preserves the source and creates at most one new application", async () => {
  const recruiter = await db.user.findUniqueOrThrow({ where: { id: ids.get("recruiter1") } });
  const entry = await db.talentEntry.findFirstOrThrow({
    where: { revokedAt: null, expiresAt: { gt: new Date() }, application: { jobGroup: { groupId: recruiter.groupId } } },
    include: { application: true },
  });
  const active = await db.jobGroup.findMany({
    where: { groupId: recruiter.groupId, active: true, job: { status: "OPEN" },
      assignments: { some: { userId: recruiter.id, active: true } } },
  });
  const oldJobs = new Set((await db.application.findMany({
    where: { candidateId: entry.application.candidateId }, select: { jobId: true },
  })).map(app => app.jobId));
  const target = active.find(group => !oldJobs.has(group.jobId));
  assert.ok(target);
  const route = "/talent-pool/" + entry.id + "/reinvite";
  const sourceKey = `reinvite:${entry.id}:${target.jobId}`;
  let created;
  try {
    await post("recruiter1", route).send({ jobGroupId: target.id }).expect(400);
    const input = { jobGroupId: target.id, consentEvidence: "Fictional candidate consent for isolated test" };
    await post("recruiter6", route).send(input).expect(404);
    const result = await post("recruiter1", route).send(input).expect(201);
    assert.equal(result.body.status, "IMPORTED");
    created = result.body.applicationId;
    const again = await post("recruiter1", route).send(input).expect(201);
    assert.deepEqual(again.body, { status: "DUPLICATE", applicationId: created });
    assert.equal(await db.intake.count({ where: { sourceKey } }), 1);
    assert.equal((await db.application.findUniqueOrThrow({ where: { id: created } })).ownerId, recruiter.id);
    assert.equal((await db.application.findUniqueOrThrow({ where: { id: entry.applicationId } })).status, "REJECTED");
  } finally {
    await db.intake.deleteMany({ where: { sourceKey } });
    if (created) {
      await db.statusHistory.deleteMany({ where: { applicationId: created } });
      await db.application.delete({ where: { id: created } });
    }
  }
});

test("batch handover requires a same-group replacement and leaves history intact", async () => {
  const lead = await db.user.findUniqueOrThrow({ where: { id: ids.get("lead1") } });
  const allocation = await db.jobGroup.findFirstOrThrow({
    where: { groupId: lead.groupId, active: true, job: { status: "OPEN" } },
  });
  const key = randomUUID();
  const owner = await db.user.create({ data: {
    email: `isolated-handover-${key}@hireflow.test`, fullName: "Disposable recruiter",
    groupId: lead.groupId, role: "RECRUITER", status: "ACTIVE",
  } });
  let candidate;
  let application;
  try {
    candidate = await db.candidate.create({ data: { normalizedEmail: `isolated-candidate-${key}@hireflow.test`, fullName: "Fictional candidate" } });
    application = await db.application.create({ data: {
      candidateId: candidate.id, jobId: allocation.jobId, jobGroupId: allocation.id,
      ownerId: owner.id, histories: { create: { to: "SCREENING" } },
    } });
    const route = "/users/" + owner.id + "/handover";
    await post("lead2", route).send({ replacementUserId: ids.get("recruiter6") }).expect(404);
    await post("lead1", route).send({ replacementUserId: ids.get("recruiter6") }).expect(409);
    const result = await post("lead1", route).send({ replacementUserId: ids.get("recruiter1") }).expect(201);
    assert.equal(result.body.transferred, 1);
    const after = await db.application.findUniqueOrThrow({ where: { id: application.id }, include: { histories: true } });
    assert.equal(after.ownerId, ids.get("recruiter1"));
    assert.equal(after.jobGroupId, allocation.id);
    assert.equal(after.histories.length, 1);
  } finally {
    await db.operation.deleteMany({ where: { payload: { path: ["previousOwnerId"], equals: owner.id } } });
    if (application) {
      await db.statusHistory.deleteMany({ where: { applicationId: application.id } });
      await db.application.delete({ where: { id: application.id } });
    }
    if (candidate) await db.candidate.delete({ where: { id: candidate.id } });
    await db.user.delete({ where: { id: owner.id } });
  }
});

test("password changes hash the new value, preserve the current session and revoke other sessions", async () => {
  const name = "isolated-" + randomUUID();
  const current = "integration-start-password";
  const user = await db.user.create({ data: {
    email: name + "@hireflow.test", fullName: "Isolated test account", role: "RECRUITER",
    status: "ACTIVE", passwordHash: await bcrypt.hash(current, 4),
  } });
  try {
    // Use already-issued real auth tokens from a separate Nest instance to
    // keep the API login limiter at its real settings for the 13-account test.
    const module = await Test.createTestingModule({ imports: [AppModule] }).compile();
    const isolated = module.createNestApplication({ logger: false });
    configureApp(isolated);
    await isolated.init();
    try {
      const api = request(isolated.getHttpServer());
      const signIn = () => api.post("/api/v1/auth/login").set("Origin", origin).send({ email: user.email, password: current }).expect(201);
      const active = await signIn();
      const older = await signIn();
      await api.post("/api/v1/me/password").set("Authorization", "Bearer " + active.body.accessToken)
        .send({ current, newPassword: "integration-replacement-password" }).expect(201);
      const updated = await db.user.findUniqueOrThrow({ where: { id: user.id } });
      assert.ok(await bcrypt.compare("integration-replacement-password", updated.passwordHash));
      await api.get("/api/v1/me").set("Authorization", "Bearer " + active.body.accessToken).expect(200);
      await api.get("/api/v1/me").set("Authorization", "Bearer " + older.body.accessToken).expect(401);
      const admin = await api.post("/api/v1/auth/login").set("Origin", origin)
        .send({ email: "admin@hireflow.test", password: "12345" }).expect(201);
      await api.post("/api/v1/users/" + user.id + "/deactivate")
        .set("Authorization", "Bearer " + admin.body.accessToken).expect(201);
      await api.get("/api/v1/me").set("Authorization", "Bearer " + active.body.accessToken).expect(401);
    } finally { await isolated.close(); }
  } finally {
    await db.session.deleteMany({ where: { userId: user.id } });
    await db.user.delete({ where: { id: user.id } });
  }
});

test("only the owner can delete a draft job, including its allocations", async () => {
  const owner = await db.user.findUniqueOrThrow({ where: { id: ids.get("lead1") } });
  const draft = (await post("lead1", "/jobs").send({
    title: "Draft deletion test", department: "QA", level: "Junior",
    description: "Draft fixture.", skills: [], headcount: 2,
  }).expect(201)).body;
  const remove = (identity, id) => http.delete("/api/v1/jobs/" + id)
    .set("Authorization", "Bearer " + tokens.get(identity));
  try {
    await http.put("/api/v1/jobs/" + draft.id + "/groups/" + owner.groupId)
      .set("Authorization", "Bearer " + tokens.get("lead1")).send({ quota: 1 }).expect(200);
    await remove("lead2", draft.id).expect(403);
    await db.job.update({ where: { id: draft.id }, data: { status: "OPEN" } });
    await remove("lead1", draft.id).expect(409);
    await db.job.update({ where: { id: draft.id }, data: { status: "DRAFT" } });
    await remove("lead1", draft.id).expect(200);
    assert.equal(await db.job.findUnique({ where: { id: draft.id } }), null);
    assert.equal(await db.jobGroup.count({ where: { jobId: draft.id } }), 0);
  } finally {
    await db.jobAssignment.deleteMany({ where: { jobGroup: { jobId: draft.id } } });
    await db.jobGroup.deleteMany({ where: { jobId: draft.id } });
    await db.job.deleteMany({ where: { id: draft.id } });
  }
});

test("Talent skills match case-insensitively without matching partial tokens", async () => {
  const recruiter = await db.user.findUniqueOrThrow({ where: { id: ids.get("recruiter1") } });
  const entry = await db.talentEntry.findFirstOrThrow({
    where: { revokedAt: null, expiresAt: { gt: new Date() }, application: {
      status: "REJECTED", jobGroup: { groupId: recruiter.groupId },
    } },
    include: { application: true },
  });

  try {
    await db.application.update({
      where: { id: entry.applicationId },
      data: { skills: ["Playwright", "TypeScript"] },
    });
    const matching = await get("recruiter1", "/talent-pool")
      .query({ skills: "playwright,TYPESCRIPT", includeTotal: "true", limit: 100 })
      .expect(200);
    assert.ok(matching.body.data.some(row => row.id === entry.id));
    assert.equal(matching.body.data.find(row => row.id === entry.id).application.skills[0], "Playwright");

    const partial = await get("recruiter1", "/talent-pool")
      .query({ skills: "play", includeTotal: "true", limit: 100 })
      .expect(200);
    assert.ok(!partial.body.data.some(row => row.id === entry.id));
  } finally {
    await db.application.update({
      where: { id: entry.applicationId },
      data: { skills: entry.application.skills ?? Prisma.DbNull },
    });
  }
});
