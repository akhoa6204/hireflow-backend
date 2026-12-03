import test from "node:test";
import assert from "node:assert/strict";
import { cvContentType, DOCX_MIME, PDF_MIME } from "../src/common/cv-content";
import { demoDocument } from "../src/common/demo-document";
import { addVietnamCalendarMonths } from "../src/common/retention";

test("CV accepts fictional PDF/DOCX fixtures and rejects mislabeled, oversized or malformed files", () => {
  assert.equal(cvContentType("CV.pdf", demoDocument(0, 1)), PDF_MIME);
  assert.equal(cvContentType("CV.docx", demoDocument(0, 2)), DOCX_MIME);
  assert.equal(cvContentType("CV.docx", demoDocument(0, 1)), undefined);
  assert.equal(cvContentType("CV.docx", Buffer.from("PK\x03\x04fake")), undefined);
  assert.equal(cvContentType("CV.pdf", Buffer.from("%PDF-not-a-file")), undefined);
  assert.equal(cvContentType("CV.pdf", Buffer.alloc(5 * 1024 * 1024 + 1)), undefined);
});

test("CV accepts a PDF with a leading newline as received from Gmail", () => {
  const pdf = demoDocument(0, 1);
  assert.equal(cvContentType("CV.pdf", Buffer.concat([Buffer.from("\n"), pdf])), PDF_MIME);
  assert.equal(cvContentType("CV.pdf", Buffer.concat([Buffer.from("<html>"), pdf])), undefined);
});

test("Talent retention uses two local calendar months and clamps the final day", () => {
  assert.equal(addVietnamCalendarMonths(new Date("2026-12-31T00:30:00+07:00"), 2).toISOString(), "2027-02-27T17:30:00.000Z");
});
