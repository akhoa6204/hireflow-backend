import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { PassThrough } from "node:stream";
import test from "node:test";
import { v2 as cloud } from "cloudinary";
import { google } from "googleapis";
import type { Intake, User } from "@prisma/client";
import type { Response as ExpressResponse } from "express";
import { cloudinaryDocumentFolder, removeCv, storeCv } from "../src/common/cv-storage";
import { demoDocument } from "../src/common/demo-document";
import { inheritedConfig } from "../src/common/system-config-registry";
import type { IntakeService } from "../src/module/applications";
import type { GoogleService } from "../src/module/google";
import type { CommunicationRepository } from "../src/repo/communication.repository";
import { SourcesService, SourcesServiceHttp } from "../src/service/communication.service";
import type { SystemConfigService } from "../src/service/system-config.service";

const config = {
  ...inheritedConfig(),
  CLOUDINARY_ENABLED: true,
  CLOUDINARY_CLOUD_NAME: "cloudinary-fixture",
  CLOUDINARY_API_KEY: "fixture-key",
  CLOUDINARY_API_SECRET: "fixture-secret",
  CLOUDINARY_ROOT_FOLDER: "hrflow",
};
const settings = { snapshot: async () => config } as SystemConfigService;
const documentId = "fc7ee241-cbe7-472d-bfe3-02b278af6d99";
const groupId = "403a6948-d181-48b5-bcce-2d8c900a16ed";
const bytes = demoDocument(1, 1);

test("folder paths separate environments and partition resumes and attachments by Vietnam month", (t) => {
  const previous = process.env.NODE_ENV;
  t.after(() => {
    if (previous === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = previous;
  });
  process.env.NODE_ENV = "production";
  const rollover = new Date("2026-11-30T17:00:00Z");
  assert.equal(cloudinaryDocumentFolder(config, "resumes", rollover), "hrflow/production/resumes/2026/12");
  process.env.NODE_ENV = "development";
  assert.equal(cloudinaryDocumentFolder({ ...config, CLOUDINARY_ROOT_FOLDER: "new/root" }, "attachments", rollover), "new/root/development/attachments/2026/12");
  for (const category of ["avatars", "certificates", "offer-letters"] as const) {
    assert.equal(cloudinaryDocumentFolder(config, category, rollover), `hrflow/development/${category}`);
  }
});

test("Gmail attachment intake uses a private Dynamic upload and never reuses filename as public ID", async (t) => {
  const fetchMode = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ settings: { folder_mode: "dynamic" } }),
  );
  const upload = t.mock.method(cloud.uploader, "upload_stream", (options, callback) => {
    assert.match(options.asset_folder, /^hrflow\/(production|development)\/resumes\/\d{4}\/\d{2}$/);
    assert.equal(options.folder, undefined);
    assert.equal(options.type, "authenticated");
    assert.equal(options.resource_type, "raw");
    assert.equal(options.overwrite, false);
    assert.match(options.public_id, /^[\da-f-]{36}\.pdf$/);
    const stream = new PassThrough();
    const chunks: Buffer[] = [];
    stream.on("data", (chunk) => chunks.push(chunk));
    stream.on("end", () => {
      assert.deepEqual(Buffer.concat(chunks), bytes);
      callback(undefined, { public_id: options.public_id });
    });
    return stream;
  });
  t.mock.method(google, "gmail", () => ({
    users: {
      messages: {
        get: async () => ({
          data: { payload: { parts: [{ filename: "Applicant Name.pdf", body: { size: bytes.length, attachmentId: "gmail-attachment" } }] } },
        }),
        attachments: {
          get: async ({ id }: { id: string }) => {
            assert.equal(id, "gmail-attachment");
            return { data: { data: bytes.toString("base64url") } };
          },
        },
      },
    },
  }));
  const repo = {
    googleAccount: { findUnique: async () => ({ id: "fixture-mailbox" }) },
    emailMessage: { updateMany: async () => ({ count: 1 }) },
    document: { findUnique: async () => ({ id: documentId }) },
  } as unknown as CommunicationRepository;
  const g = { auth: async () => ({}) } as unknown as GoogleService;
  let importedKey = "";
  const intake = {
    importReceipt: async (_id: string, _group: string, _person: unknown, doc: { storageKey: string }) => {
      importedKey = doc.storageKey;
      return { applicationId: documentId };
    },
  } as unknown as IntakeService;
  const receipt = {
    id: documentId,
    source: "GMAIL",
    externalRef: "gmail-message",
    sourceOwnerId: "mailbox-owner",
    payload: { person: { fullName: "Applicant Name", email: "candidate@example.test" } },
  } as Intake;

  await new SourcesService(repo, g, intake, settings).process(receipt, groupId);
  const second = await storeCv("Applicant Name.pdf", bytes, config);
  assert.notEqual(second.storageKey, importedKey);
  assert.equal(upload.mock.callCount(), 2);
  assert.equal(fetchMode.mock.callCount(), 1);
});

test("Fixed mode stores Cloudinary's full ID and deletes that exact authenticated asset", async (t) => {
  t.mock.method(globalThis, "fetch", async () => Response.json({ settings: { folder_mode: "fixed" } }));
  t.mock.method(cloud.uploader, "upload_stream", (options, callback) => {
    assert.equal(options.asset_folder, undefined);
    assert.match(options.folder, /^another-root\/(production|development)\/resumes\/\d{4}\/\d{2}$/);
    const stream = new PassThrough();
    stream.resume();
    stream.on("end", () => callback(undefined, { public_id: `${options.folder}/${options.public_id}` }));
    return stream;
  });
  const fixedConfig = { ...config, CLOUDINARY_CLOUD_NAME: "fixed-fixture", CLOUDINARY_ROOT_FOLDER: "another-root" };
  const asset = await storeCv("test.pdf", bytes, fixedConfig);
  assert.match(asset.storageKey, /^another-root\//);
  t.mock.method(cloud.uploader, "destroy", async (key, options) => {
    assert.equal(key, asset.storageKey);
    assert.equal(options.resource_type, "raw");
    assert.equal(options.type, "authenticated");
    return { result: "ok" };
  });
  await removeCv(asset.storageKey, fixedConfig);
});

test("legacy CV previews and downloads use the stored ID and enforce group access", async (t) => {
  const legacyKey = "hireflow/previous-intake/previous-checksum";
  const repo = {
    document: {
      findUnique: async () => ({
        applicationId: documentId,
        storageKey: legacyKey,
        fileName: "previous.pdf",
        size: bytes.length,
        mimeType: "application/pdf",
        sha256: createHash("sha256").update(bytes).digest("hex"),
      }),
    },
    application: {
      findFirst: async ({ where }: { where: { jobGroup: { groupId: string } } }) =>
        where.jobGroup.groupId === groupId ? { id: documentId } : null,
    },
  } as unknown as CommunicationRepository;
  const privateUrl = t.mock.method(cloud.utils, "private_download_url", (key, format, options) => {
    assert.equal(key, legacyKey);
    assert.equal(format, "");
    assert.equal(options.type, "authenticated");
    assert.equal(options.resource_type, "raw");
    return "https://storage.example.test/private-fixture";
  });
  t.mock.method(globalThis, "fetch", async () => new Response(new Uint8Array(bytes)));
  const headers = new Map<string, string>();
  const result = {
    set: (key: string, value: string) => headers.set(key, value),
    type: () => result,
    send: (data: Buffer) => assert.deepEqual(data, bytes),
  } as unknown as ExpressResponse;

  const service = new SourcesServiceHttp(repo, {} as GoogleService, {} as SourcesService, settings);
  const actor = { role: "RECRUITER", groupId } as User;
  await assert.rejects(service.download({ ...actor, groupId: documentId }, documentId, result), /Application not found/);
  assert.equal(privateUrl.mock.callCount(), 0);
  await service.download(actor, documentId, result, true);
  assert.match(headers.get("Content-Disposition")!, /^inline/);
  assert.equal(headers.get("Cache-Control"), "private, no-store");
  await service.download(actor, documentId, result);
  assert.match(headers.get("Content-Disposition")!, /^attachment/);
});
