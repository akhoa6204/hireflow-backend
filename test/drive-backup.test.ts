import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { DriveBackupService, driveFolderId } from "../src/service/drive-backup.service";

test("Drive backup reuses a reserved ID after a successful upload loses its response", async (t) => {
  const bytes = Buffer.from("%PDF-1.7\nExample");
  const document = {
    id: "document",
    storageKey: "private.pdf",
    fileName: "cv.pdf",
    mimeType: "application/pdf",
    size: bytes.length,
    sha256: createHash("sha256").update(bytes).digest("hex"),
    driveBackupFileId: "reserved-id",
  };
  const writes: Array<{ data: Record<string, unknown> }> = [];
  const db = {
    $queryRaw: async () => [],
    async $transaction<T>(operation: (tx: unknown) => Promise<T>) { return operation(db); },
    document: {
      async updateMany(args: { data: Record<string, unknown> }) {
        writes.push(args);
        return { count: 1 };
      },
    },
  };
  let errorStatus = 409;
  const drive = {
    files: {
      async create(args: { requestBody: { id: string; parents: string[] } }) {
        assert.equal(args.requestBody.id, "reserved-id");
        assert.deepEqual(args.requestBody.parents, ["group-folder"]);
        throw { response: { status: errorStatus } };
      },
      async get(args: { fileId: string }) {
        assert.equal(args.fileId, "reserved-id");
        return { data: { parents: ["group-folder"], size: String(bytes.length) } };
      },
    },
  };
  t.mock.method(globalThis, "fetch", async () => new Response(bytes));
  const service = new DriveBackupService(db as never, {} as never);
  await service["copyDocument"](drive as never, "group-folder", "group", new Date(), document as never, {
    CLOUDINARY_ENABLED: true,
    CLOUDINARY_CLOUD_NAME: "test",
    CLOUDINARY_API_KEY: "test",
    CLOUDINARY_API_SECRET: "test",
  } as never);
  assert.equal(writes[0].data.driveBackupFileId, "reserved-id");
  assert.ok(writes[1].data.driveBackupCompletedAt instanceof Date);
  assert.equal(writes[1].data.driveBackupRetryAt, null);
  assert.equal(writes[0].data.driveBackupDestinationId, "group-folder");
  errorStatus = 403;
  await assert.rejects(service["copyDocument"](drive as never, "group-folder", "group", new Date(), document as never, {
    CLOUDINARY_ENABLED: true, CLOUDINARY_CLOUD_NAME: "test", CLOUDINARY_API_KEY: "test", CLOUDINARY_API_SECRET: "test",
  } as never));
  assert.match(String(writes[3].data.driveBackupError), /quyền chỉnh sửa/);
});


test("Drive backup accepts folder URLs and rejects file URLs or other origins", () => {
  assert.equal(driveFolderId("https://drive.google.com/drive/u/1/folders/folder_123?usp=sharing"), "folder_123");
  assert.equal(driveFolderId("https://drive.google.com/file/d/folder_123/view"), null);
  assert.equal(driveFolderId("https://drive.google.com.example.org/drive/folders/folder_123"), null);
});
