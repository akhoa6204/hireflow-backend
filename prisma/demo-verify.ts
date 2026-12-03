import assert from "node:assert/strict";
import bcrypt from "bcryptjs";
import { demoDatabase, demoId, demoUsers } from "./demo-seed";

async function verify() {
  const db = demoDatabase();
  try {
    const users = await db.user.findMany({ where: { id: { in: demoUsers.map(([key]) => demoId(`user:${key}`)) } } });
    assert.equal(users.length, 13);
    assert.equal(users.filter(user => user.role === "ADMIN" && user.groupId === null).length, 1);
    for (const [key] of demoUsers) {
      const user = users.find(record => record.email === `${key}@hireflow.test`);
      assert.ok(user?.passwordHash);
      assert.equal(user.status, "ACTIVE");
      assert.ok(await bcrypt.compare("12345", user.passwordHash));
    }
    for (const index of [0, 1]) {
      const members = users.filter(user => user.groupId === demoId(`group:${index}`));
      assert.equal(members.filter(user => user.role === "HR_LEAD").length, 1);
      assert.equal(members.filter(user => user.role === "RECRUITER").length, 5);
    }
    const jobs = await db.job.findMany({
      where: { code: { startsWith: "HF-DEMO-" } },
      include: { groups: { include: { assignments: { include: { user: true } }, applications: { include: { owner: true } } } } },
    });
    assert.equal(jobs.length, 12);
    const keys = new Set<string>();
    const owners = new Set<string>();
    for (const job of jobs) {
      assert.ok(job.groups.filter(group => group.active).reduce((total, group) => total + group.quota, 0) <= job.headcount);
      for (const group of job.groups) {
        assert.ok(group.applications.filter(application => application.status === "HIRED").length <= group.quota);
        for (const assignment of group.assignments) assert.equal(assignment.user.groupId, group.groupId);
        for (const application of group.applications) {
          assert.equal(application.jobId, job.id);
          assert.equal(application.owner.groupId, group.groupId);
          assert.ok(group.assignments.some(assignment => assignment.active && assignment.userId === application.ownerId));
          const key = `${application.candidateId}:${job.id}`;
          assert.ok(!keys.has(key));
          keys.add(key);
          owners.add(application.ownerId);
        }
      }
    }
    assert.equal(keys.size, 150);
    assert.equal(owners.size, 10);
    const jobFilter = { code: { startsWith: "HF-DEMO-" } };
    const appFilter = { job: jobFilter };
    const mailFilter = { googleSubject: { startsWith: "demo-fixture-" } };
    const forms = await db.googleForm.findMany({ where: { googleAccount: mailFilter }, include: {
      googleAccount: true, mappings: { include: { jobGroup: { include: { assignments: true } } } },
    } });
    for (const form of forms) {
      assert.notEqual(form.status, "CONNECTED");
      assert.equal(form.googleAccount.status, "DISCONNECTED");
      assert.equal(form.googleAccount.accessTokenEnc, null);
      assert.equal(form.googleAccount.refreshTokenEnc, null);
      for (const mapping of form.mappings) assert.ok(mapping.jobGroup.assignments.some(
        assignment => assignment.active && assignment.userId === form.googleAccount.userId,
      ));
    }
    const messages = await db.emailMessage.findMany({ where: { googleAccount: mailFilter }, select: { threadId: true } });
    const result = {
      users: users.length, groups: await db.group.count({ where: { id: { in: [demoId("group:0"), demoId("group:1")] } } }),
      jobs: jobs.length, jobGroups: jobs.reduce((sum, job) => sum + job.groups.length, 0),
      assignments: await db.jobAssignment.count({ where: { jobGroup: { job: jobFilter } } }),
      candidates: await db.candidate.count({ where: { applications: { some: appFilter } } }), applications: keys.size,
      conversations: new Set(messages.map(message => message.threadId)).size, messages: messages.length,
      forms: forms.length, mappings: forms.reduce((sum, form) => sum + form.mappings.length, 0),
      intakes: await db.intake.count({ where: { sourceKey: { startsWith: "demo:" } } }),
      documents: await db.document.count({ where: { application: appFilter } }),
      interviews: await db.interview.count({ where: { application: appFilter } }),
      attendees: await db.attendee.count({ where: { interview: { application: appFilter } } }),
      feedbackTokens: await db.feedbackToken.count({ where: { attendee: { interview: { application: appFilter } } } }),
      feedback: await db.feedback.count({ where: { attendee: { interview: { application: appFilter } } } }),
      talentEntries: await db.talentEntry.count({ where: { application: appFilter } }),
      templates: await db.template.count({ where: { creatorId: { in: users.map(user => user.id) } } }),
    };
    assert.equal(result.candidates, 100);
    assert.equal(result.conversations, 30);
    assert.equal(result.messages, 60);
    assert.ok(result.interviews >= 25);
    assert.equal(result.talentEntries, 15);
    assert.equal(result.templates, 38);
    console.log(JSON.stringify(result, null, 2));
  } finally {
    await db.$disconnect();
  }
}

verify().catch(error => { console.error(error.message); process.exitCode = 1; });
