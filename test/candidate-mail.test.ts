import { strict as assert } from "node:assert";
import { test } from "node:test";
import { brandedCandidateMail, candidateInterviewSchedule } from "../src/common/candidate-mail";

test("interview email embeds the logo and uses the scheduled start, end and Meet link", async () => {
  const schedule = candidateInterviewSchedule({
    startAt: new Date("2026-12-08T03:00:00Z"),
    endAt: new Date("2026-12-08T04:00:00Z"),
    meetLink: "https://meet.google.com/abc-defg-hij",
    location: null,
  }, "Backend Developer");
  const url = new URL(schedule.calendarUrl);
  assert.equal(url.origin, "https://calendar.google.com");
  assert.equal(url.searchParams.get("dates"), "20261208T030000Z/20261208T040000Z");
  assert.equal(url.searchParams.get("ctz"), "Asia/Ho_Chi_Minh");
  assert.equal(url.searchParams.get("location"), schedule.meetUrl);
  assert.match(schedule.time, /10:00.*11:00/);

  const raw = await brandedCandidateMail({
    to: "candidate@example.test", from: "recruiter@example.test",
    subject: "Interview", body: "A < B", schedule,
  });
  const mime = Buffer.from(raw, "base64url").toString().replace(/=\r?\n/g, "");
  assert.match(mime, /Content-ID: <hireflow-logo@branding>/);
  assert.match(mime, /calendar\.google\.com/);
  assert.match(mime, /meet\.google\.com/);
  assert.match(mime, /A &lt; B/);
  assert.ok(mime.indexOf("A &lt; B") < mime.indexOf('src=3D"cid:hireflow-logo@branding"'));
  assert.doesNotMatch(mime, /<h1\b/);
});
