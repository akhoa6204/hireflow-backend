const { after, test } = require("node:test");
const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const { Writable } = require("node:stream");
const { PrismaClient } = require("@prisma/client");
const { google } = require("googleapis");
const cloud = require("cloudinary").v2;
const { CommunicationRepository } = require("../dist/repo/communication.repository");
const { ApplicationsRepository } = require("../dist/repo/applications.repository");
const { InterviewsRepository } = require("../dist/repo/interviews.repository");
const { JobsRepository } = require("../dist/repo/jobs.repository");
const { JobsService } = require("../dist/service/jobs.service");
const { SourcesService, SourcesServiceHttp, MailService } = require("../dist/service/communication.service");
const { ApplicationsService, IntakeService } = require("../dist/service/applications.service");
const { InterviewService } = require("../dist/service/interviews.service");
const { inheritedConfig } = require("../dist/common/system-config-registry");
const { demoDocument } = require("../dist/common/demo-document");

assert.equal(process.env.NODE_ENV, "test");
assert.equal(new URL(process.env.DATABASE_URL).pathname, "/hireflow_test");
assert.equal(process.env.SYNC_ENABLED, "false");
const db = new PrismaClient();
after(() => db.$disconnect());
const actor = index => db.user.findUniqueOrThrow({ where: { email: "recruiter" + index + "@hireflow.test" }, include: { google: true } });
const suffix = () => randomUUID().replaceAll("-", "");
const fakeProvider = { auth: async () => ({}), own: async user => user.google };

test("mock Gmail, Forms and Drive ingest safely, preserve cross-group ownership and link a reply", async context => {
  const key = suffix();
  const address = `gmail-${key}@hireflow.test`;
  const formsAddress = `form-${key}@hireflow.test`;
  const owner = await actor(1), other = await actor(6);
  const job = await db.job.findUniqueOrThrow({ where: { code: "HF-DEMO-001" }, include: { groups: true } });
  const first = job.groups.find(group => group.groupId === owner.groupId);
  // Group B demo quota is full. A duplicate must be identified before quota rules apply.
  const second = job.groups.find(group => group.groupId === other.groupId);
  const bytes = demoDocument(1, 1);
  const connector = new CommunicationRepository(db);
  const sources = new SourcesService(connector, fakeProvider, new IntakeService(new ApplicationsRepository(db)), {
    snapshot: async () => ({ ...inheritedConfig(), CLOUDINARY_ENABLED: true, CLOUDINARY_CLOUD_NAME: "test-cloud",
      CLOUDINARY_API_KEY: "fixture-key", CLOUDINARY_API_SECRET: "fixture-secret", CLOUDINARY_ROOT_FOLDER: "hrflow" }),
  });
  const service = new SourcesServiceHttp(connector, fakeProvider, sources);
  const mail = new MailService(connector, fakeProvider);
  let inbox = `test-inbox-${key}-a`;
  let sent;
  let autoSearches = 0;
  const replyIds = [];
  const messages = {
    list: async ({ q }) => {
      if (q === "newer_than:30d -in:sent") return { data: { messages: replyIds.map(id => ({ id, threadId: `test-thread-${key}` })) } };
      if (q === "label:HireFlow") return { data: { messages: [] } };
      assert.match(q, /has:attachment -in:sent/);
      if (q.includes('subject:"Ứng tuyển"')) {
        return { data: { messages: [{ id: `title-intake-${key}` }, { id: `unmatched-${key}` }] } };
      }
      if (!q.includes('subject:"HF-DEMO-001"')) return { data: { messages: [] } };
      autoSearches++;
      return { data: { messages: [{ id: inbox }, { id: `unmatched-${key}` }] } };
    },
    get: async ({ id }) => ({ data: {
      id, threadId: id.startsWith("title-intake-") ? `title-thread-${key}` : `test-thread-${key}`, labelIds: [],
      payload: { headers: [
        { name: "From", value: `Mai Văn Demo <${address}>` },
        { name: "To", value: owner.email }, { name: "Subject", value: id.startsWith("unmatched-") ? "CV không có mã Job" : id.startsWith("title-intake-") ? "Ứng tuyển [Backend Dev] - Mai" : "Ứng tuyển [HF-DEMO-001]" },
        { name: "Message-ID", value: `<${id}@hireflow.test>` },
      ], parts: id.endsWith("-text") ? [] : [{ filename: "CV.pdf", mimeType: "application/pdf", body: { size: bytes.length, attachmentId: "cv" } }] },
    } }),
    attachments: { get: async () => ({ data: { data: bytes.toString("base64url") } }) },
    send: async ({ requestBody }) => {
      sent = requestBody;
      return { data: { id: `test-outbound-${key}`, threadId: `test-thread-${key}` } };
    },
  };
  context.mock.method(google, "gmail", () => ({ users: { messages } }));
  context.mock.method(google, "forms", () => ({ forms: { responses: { list: async () => ({ data: {
    responses: [{ responseId: `test-form-response-${key}`, answers: {
      name: { textAnswers: { answers: [{ value: "Trần Văn Demo" }] } },
      email: { textAnswers: { answers: [{ value: formsAddress }] } },
      cv: { fileUploadAnswers: { answers: [{ fileId: "fictional-drive-file" }] } },
      position: { textAnswers: { answers: [{ value: "Backend Developer" }] } },
      availability: { textAnswers: { answers: [{ value: "02 tuần" }] } },
    } }],
  } }) } } }));
  context.mock.method(google, "drive", () => ({ files: {
    get: async ({ alt }) => ({ data: alt === "media" ? bytes : { name: "CV.pdf", size: String(bytes.length), mimeType: "application/pdf" } }),
  } }));
  context.mock.method(globalThis, "fetch", async (url) => {
    assert.equal(url, "https://api.cloudinary.com/v1_1/test-cloud/config?settings=true");
    return Response.json({ settings: { folder_mode: "dynamic" } });
  });
  context.mock.method(cloud.uploader, "upload_stream", (options, done) => {
    assert.equal(options.type, "authenticated");
    assert.match(options.asset_folder, /^hrflow\/development\/resumes\/\d{4}\/\d{2}$/);
    const chunks = [];
    return new Writable({
      write(chunk, _encoding, callback) {
        chunks.push(chunk);
        callback();
      },
      final(callback) {
        assert.deepEqual(Buffer.concat(chunks), bytes);
        done(undefined, { public_id: options.public_id });
        callback();
      },
    });
  });
  context.mock.method(cloud.uploader, "destroy", async () => ({ result: "ok" }));
  let form;
  const assignments = { jobGroupId: first.id, userId: owner.id };
  const legacyAssignment = await db.jobAssignment.findUnique({ where: { jobGroupId_userId: assignments } });
  try {
    await db.jobAssignment.updateMany({ where: assignments, data: { active: false } });
    const jobs = new JobsService(new JobsRepository(db));
    assert.ok((await jobs.list(owner, { assigned: "true", search: job.code })).some(item => item.id === job.id));
    const detail = await jobs.detail(owner, job.id);
    assert.ok(detail.groups.find(group => group.id === first.id).group.name);
    assert.deepEqual(await jobs.list({ ...owner, groupId: null }, { search: job.code }), []);
    await sources.pollMail(owner.google, owner.groupId);
    await sources.pollMail(owner.google, owner.groupId);
    assert.equal(autoSearches, 2);
    assert.equal(await db.emailMessage.count({ where: { externalId: `unmatched-${key}` } }), 0);
    const byTitle = await db.intake.findUniqueOrThrow({
      where: { sourceKey: `mail:${owner.google.id}:title-intake-${key}` },
    });
    assert.equal(byTitle.status, "PENDING_REVIEW");
    const matches = (await service.intakes(owner, { page: "1", limit: "100" })).find(item => item.id === byTitle.id);
    assert.ok(matches.suggestedJobs.some(item => item.jobGroupId === first.id));
    const receiptA = await db.intake.findUniqueOrThrow({ where: { sourceKey: `mail:${owner.google.id}:${inbox}` } });
    assert.equal(receiptA.status, "PENDING_REVIEW");
    assert.ok((await service.notifications(owner)).some(item => item.id.startsWith("mail:")));
    const pendingPage = await service.intakes(owner, { pendingOnly: "true", includeTotal: "true", limit: "1" });
    assert.equal(pendingPage.data.length, 1);
    assert.ok(pendingPage.meta.total >= 1);
    const mailPage = await service.inbox(owner, { includeTotal: "true", limit: "1" });
    assert.equal(mailPage.data.length, 1);
    assert.ok(mailPage.meta.total >= 1);
    assert.equal(await db.candidate.count({ where: { normalizedEmail: address } }), 0);
    const review = (await service.intakes(owner, { page: "1", limit: "100" })).find(item => item.id === receiptA.id);
    assert.ok(review.suggestedJobs.some(item => item.jobGroupId === first.id));
    const imported = await service.approve(owner, receiptA.id, { jobGroupId: first.id });
    assert.equal(imported.status, "IMPORTED");
    const application = await db.application.findUniqueOrThrow({ where: { id: imported.applicationId }, include: { histories: true } });
    assert.equal(application.ownerId, owner.id);
    assert.equal(application.status, "SCREENING");
    assert.ok(application.histories.some(history => history.to === "SCREENING" && history.actorId === owner.id));
    replyIds.push(`test-inbox-${key}-reply-text`, `test-inbox-${key}-reply-cv`);
    await sources.pollMail(owner.google, owner.groupId);
    await sources.pollMail(owner.google, owner.groupId);
    const replies = await db.emailMessage.findMany({
      where: { googleAccountId: owner.google.id, externalId: { in: replyIds }, classification: "CANDIDATE_REPLY" },
    });
    assert.equal(replies.length, 2);
    assert.ok(replies.every(message => message.applicationId === imported.applicationId));
    assert.equal(replies.find(message => message.externalId.endsWith("-cv")).attachmentMetadata[0].filename, "CV.pdf");
    assert.equal(await db.intake.count({ where: { externalRef: { in: replyIds } } }), 0);
    replyIds.length = 0;
    const parent = await db.emailMessage.findFirstOrThrow({ where: { googleAccountId: owner.google.id, applicationId: imported.applicationId, externalId: inbox } });
    const reply = await mail.send(owner, imported.applicationId, { subject: "Re: Backend Developer", body: "Mock reply", replyToMessageId: parent.id, idempotencyKey: randomUUID() });
    assert.equal(reply.status, "SUCCEEDED");
    assert.equal(sent.threadId, parent.threadId);
    const mime = Buffer.from(sent.raw, "base64url").toString();
    assert.match(mime, /In-Reply-To:/);
    assert.match(mime, /Content-Type: text\/plain/);
    assert.match(mime, /Content-Type: text\/html/);
    assert.match(mime, /Content-Type: image\/png/);
    assert.match(mime, /Content-ID: <hireflow-logo@branding>/);
    inbox = `test-inbox-${key}-b`;
    await sources.pollMail(other.google, other.groupId);
    const receiptB = await db.intake.findUniqueOrThrow({ where: { sourceKey: `mail:${other.google.id}:${inbox}` } });
    const duplicate = await service.approve(other, receiptB.id, { jobGroupId: second.id });
    assert.deepEqual(duplicate, { status: "DUPLICATE", sameGroup: false });
    assert.equal(await db.application.count({ where: { candidate: { normalizedEmail: address } } }), 1);
    assert.equal(await db.document.count({ where: { applicationId: imported.applicationId } }), 1);

    form = await db.googleForm.create({ data: {
      googleAccountId: owner.google.id, externalId: `test-form-${key}`, title: "Disposable Form mock",
      mode: "MULTIPLE_JOBS", status: "CONNECTED",
      fieldMapping: { fullName: "name", email: "email", cv: "cv", job: "position",
        custom: [{ label: "Có thể bắt đầu", questionId: "availability" }] },
    }, include: { mappings: true } });
    const mockForm = { ...form, mappings: [{ optionValue: "Backend Developer", jobGroupId: first.id }], googleAccount: { ...owner.google, user: owner } };
    await sources.pollForm(mockForm);
    const formKey = `form:${form.id}:test-form-response-${key}`;
    const failed = await db.intake.findUniqueOrThrow({ where: { sourceKey: formKey } });
    assert.equal(failed.status, "PENDING_REVIEW");
    assert.equal(await db.candidate.count({ where: { normalizedEmail: formsAddress } }), 0);
    assert.equal((await service.approve(owner, failed.id, { jobGroupId: first.id })).status, "IMPORTED");
    await sources.pollForm(mockForm);
    assert.equal(await db.intake.count({ where: { sourceKey: formKey } }), 1);
    const formApplication = await db.application.findFirstOrThrow({ where: { candidate: { normalizedEmail: formsAddress } } });
    assert.equal(formApplication.status, "SCREENING");
    const applicationDetail = await new ApplicationsService(new ApplicationsRepository(db)).detail(owner, formApplication.id);
    assert.deepEqual(applicationDetail.intakes[0].customAnswers, [{ label: "Có thể bắt đầu", values: ["02 tuần"] }]);
    assert.equal(applicationDetail.intakes[0].payload, undefined);
  } finally {
    if (legacyAssignment?.active) await db.jobAssignment.updateMany({ where: assignments, data: { active: true } });
    const candidates = await db.candidate.findMany({ where: { normalizedEmail: { in: [address, formsAddress] } }, select: { id: true } });
    const ids = candidates.map(candidate => candidate.id);
    const applications = await db.application.findMany({ where: { candidateId: { in: ids } }, select: { id: true } });
    const appIds = applications.map(application => application.id);
    for (const applicationId of appIds) await db.operation.deleteMany({ where: { payload: { path: ["applicationId"], equals: applicationId } } });
    await db.emailMessage.deleteMany({ where: { threadId: `test-thread-${key}` } });
    await db.intake.deleteMany({ where: { OR: [
      { externalRef: { startsWith: `test-inbox-${key}` } }, { externalRef: `test-form-response-${key}` },
    ] } });
    await db.document.deleteMany({ where: { applicationId: { in: appIds } } });
    await db.statusHistory.deleteMany({ where: { applicationId: { in: appIds } } });
    await db.application.deleteMany({ where: { id: { in: appIds } } });
    await db.candidate.deleteMany({ where: { id: { in: ids } } });
    if (form) await db.googleForm.delete({ where: { id: form.id } });
  }
});

test("mock Calendar creates and reschedules a Meet interview; feedback is independent and single-use", async context => {
  const key = suffix();
  const owner = await actor(1);
  const application = await db.application.findFirstOrThrow({ where: { ownerId: owner.id, status: "INTERVIEW" }, include: { candidate: true } });
  const service = new InterviewService(new InterviewsRepository(db), fakeProvider);
  const meetLink = "https://meet.example.test/fixture";
  const eventId = `mock-event-${key}`;
  const response = { data: { id: eventId, hangoutLink: meetLink } };
  const mockEvents = {
    insert: async ({ requestBody }) => {
      assert.equal(requestBody.conferenceData.createRequest.conferenceSolutionKey.type, "hangoutsMeet");
      assert.ok(!requestBody.attendees.some(attendee => attendee.email === owner.google.email));
      return response;
    },
    get: async () => ({ data: { attendees: [{ email: application.candidate.normalizedEmail, responseStatus: "accepted" }] } }),
    patch: async ({ eventId: existing, requestBody }) => {
      assert.equal(existing, eventId);
      if (requestBody.attendees.some(guest => guest.email === "calendar-mock-replacement@hireflow.test")) {
        assert.deepEqual(Object.keys(requestBody), ["attendees"]);
        assert.equal(requestBody.attendees.find(guest => guest.email === application.candidate.normalizedEmail).responseStatus, "accepted");
      }
      return response;
    },
  };
  context.mock.method(google, "calendar", () => ({ events: mockEvents }));
  const links = [];
  context.mock.method(google, "gmail", () => ({ users: { messages: {
    send: async ({ requestBody }) => {
      links.push(Buffer.from(requestBody.raw, "base64url").toString().match(/#token=([a-f\d]{64})/)?.[1]);
      return { data: { id: "mock-message" } };
    },
  } } }));
  const dates = days => ({
    startAt: new Date(Date.now() + days * 86_400_000).toISOString(),
    endAt: new Date(Date.now() + days * 86_400_000 + 3_600_000).toISOString(),
  });
  let interview;
  try {
    interview = await service.schedule(owner, application.id, {
      ...dates(2), timezone: "Asia/Ho_Chi_Minh", mode: "ONLINE",
      interviewerEmails: [owner.google.email, "calendar-mock-b@hireflow.test"],
    });
    assert.equal(interview.status, "SCHEDULED");
    assert.equal(interview.meetLink, meetLink);
    const month = new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short" })
      .format(new Date(interview.startAt)).slice(0, 7);
    const filtered = await service.list(owner, { search: "calendar-mock-b", month, limit: "1", includeTotal: "true" });
    assert.equal(filtered.meta.total, 1);
    assert.equal(filtered.data[0].id, interview.id);
    assert.ok(filtered.data[0].application.candidate.fullName);
    assert.equal((await service.list(owner, { month, search: "calendar-mock-b", limit: "1", page: "2", includeTotal: "true" })).data.length, 0);
    assert.deepEqual(await service.list({ ...owner, groupId: randomUUID() }, { month, search: "calendar-mock-b" }), []);
    const newTimes = dates(3);
    const updated = await service.reschedule(owner, interview.id, { ...newTimes, mode: "ONLINE" });
    assert.equal(updated.status, "SUCCEEDED");
    const replaced = await service.reschedule(owner, interview.id, {
      ...newTimes, mode: "ONLINE", attendeesOnly: true,
      interviewerEmails: [owner.google.email, "calendar-mock-replacement@hireflow.test"],
    });
    assert.equal(replaced.status, "SUCCEEDED");
    // Advance only this disposable appointment to its completion window.
    const time = dates(-1);
    await db.interview.update({ where: { id: interview.id }, data: { startAt: new Date(time.startAt), endAt: new Date(time.endAt) } });
    await service.complete(owner, interview.id);
    const inbox = new SourcesServiceHttp(new CommunicationRepository(db), fakeProvider);
    const notifications = await inbox.notifications(owner);
    assert.ok(notifications.some(item => item.id === `interview:${interview.id}`));
    assert.ok(notifications.some(item => item.id === `feedback:${interview.id}:2`));
    assert.equal((await service.list(owner, { interviewId: interview.id }))[0].id, interview.id);
    const people = await db.attendee.findMany({ where: { interviewId: interview.id, type: "INTERVIEWER" } });
    assert.ok(people.some(person => person.email === owner.google.email && person.response === "ACCEPTED"));
    const result = await service.links(owner, interview.id, { attendeeIds: people.map(person => person.id) });
    assert.ok(result.every(entry => entry.status === "SENT"));
    assert.ok(!(await inbox.notifications(owner)).some(item => item.id.startsWith(`feedback:${interview.id}:`)));
    assert.equal(new Set(links).size, 2);
    const token = links[0];
    assert.ok(token);
    assert.ok((await service.view(token)).jobTitle);
    const scores = { token, technical: 4, communication: 4, problemSolving: 4, recommendation: "HIRE" };
    const verification = await Promise.allSettled([service.feedback(scores), service.feedback(scores)]);
    assert.equal(verification.filter(entry => entry.status === "fulfilled").length, 1);
  } finally {
    if (interview) {
      await db.operation.deleteMany({ where: { payload: { path: ["interviewId"], equals: interview.id } } });
      await db.feedback.deleteMany({ where: { attendee: { interviewId: interview.id } } });
      await db.feedbackToken.deleteMany({ where: { attendee: { interviewId: interview.id } } });
      await db.attendee.deleteMany({ where: { interviewId: interview.id } });
      await db.interview.delete({ where: { id: interview.id } });
    }
  }
});
