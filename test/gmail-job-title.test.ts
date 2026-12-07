import assert from "node:assert/strict";
import { test } from "node:test";
import { matchesJobTitle } from "../src/service/communication.service";

test("Gmail title matching recognizes a full title and meaningful prefixes in brackets", () => {
  assert.equal(matchesJobTitle("Ứng tuyển [backend dev] - An", "Backend Developer"), true);
  assert.equal(matchesJobTitle("Ứng tuyển [ky su phan mem]", "Kỹ sư phần mềm"), true);
  assert.equal(matchesJobTitle("Ứng tuyển Backend Dev - An", "Backend Developer"), true);
  assert.equal(matchesJobTitle("Backend Developer application", "Backend Developer"), true);
  assert.equal(matchesJobTitle("Ứng tuyển [Backend Dev]", "Frontend Developer"), false);
  assert.equal(matchesJobTitle("Ứng tuyển [B]", "Backend Developer"), false);
});
