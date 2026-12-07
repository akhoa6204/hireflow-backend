import { Injectable, Logger } from "@nestjs/common";
import { Cron } from "@nestjs/schedule";
import type { Document, Group, User } from "@prisma/client";
import { v2 as cloud } from "cloudinary";
import { google, drive_v3 } from "googleapis";
import { z } from "zod";
import { createHash } from "node:crypto";
import { Readable } from "node:stream";
import { Db, id, parse, requireThat } from "../common/core";
import { cloudOptions, cvLimit } from "../common/cv-storage";
import { DRIVE_BACKUP_SCOPE, GoogleService } from "./google.service";

const retryDelay = 5 * 60_000;
const requestOptions = { timeout: 20_000, retry: false };

function status(error: unknown) {
  return (error as { response?: { status?: number } } | null)?.response?.status;
}

export function driveFolderId(value: unknown) {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value.trim());
    if (url.origin !== "https://drive.google.com" || url.username || url.password) return null;
    return /^\/drive\/(?:u\/\d+\/)?folders\/([A-Za-z0-9_-]{5,200})\/?$/.exec(url.pathname)?.[1] ?? null;
  } catch {
    return null;
  }
}

@Injectable()
export class DriveBackupService {
  private busy = false;
  private readonly logger = new Logger(DriveBackupService.name);

  constructor(private readonly db: Db, private readonly oauth: GoogleService) {}

  @Cron("*/2 * * * *")
  async sync() {
    if (this.busy) return;
    this.busy = true;
    try {
      const config = await this.oauth.settings();
      if (!config.GOOGLE_ENABLED) return;
      const groups = await this.db.group.findMany({
        where: { driveBackupEnabledAt: { not: null } },
      });
      for (const group of groups) {
        try {
          await this.syncGroup(group, config);
        } catch {
          this.logger.warn(`Drive CV backup unavailable for group ${group.id}`);
        }
      }
    } finally {
      this.busy = false;
    }
  }

  private groupId(actor: User, requestedGroupId?: string) {
    requireThat(actor.role === "ADMIN" ? requestedGroupId : actor.role === "HR_LEAD" && actor.groupId && !requestedGroupId,
      "Bạn không có quyền quản lý sao lưu.", "forbidden");
    return parse(id, requestedGroupId ?? actor.groupId);
  }

  async summary(actor: User, requestedGroupId?: string) {
    const groupId = this.groupId(actor, requestedGroupId);
    const group = await this.db.group.findUniqueOrThrow({ where: { id: groupId } });
    const scope = { application: { jobGroup: { groupId } },
      storageKey: { not: { startsWith: "demo-metadata-only/" } } };
    const completed = await this.db.document.count({ where: { ...scope, driveBackupCompletedAt: { not: null } } });
    if (!group.driveBackupFolderId || !group.driveBackupEnabledAt)
      return { completed, pending: 0, failed: 0, connection: "disabled" };
    const pendingScope = { ...scope, createdAt: { gte: group.driveBackupEnabledAt }, driveBackupCompletedAt: null };
    const failure = { driveBackupError: { not: null }, OR: [
      { driveBackupDestinationId: null }, { driveBackupDestinationId: group.driveBackupFolderId },
    ] };
    const [pending, failed, connected, config] = await Promise.all([
      this.db.document.count({ where: { ...pendingScope, OR: [
        { driveBackupError: null },
        { driveBackupDestinationId: { not: group.driveBackupFolderId } },
      ] } }),
      this.db.document.count({ where: { ...pendingScope, ...failure } }),
      this.db.googleAccount.count({ where: {
        id: group.driveBackupAccountId ?? undefined,
        status: "CONNECTED", scopes: { has: DRIVE_BACKUP_SCOPE },
        user: { groupId, role: "HR_LEAD", status: "ACTIVE" },
      } }),
      this.oauth.settings(),
    ]);
    return { completed, pending, failed, connection: config.GOOGLE_ENABLED && group.driveBackupAccountId && connected
      ? "connected" : "disconnected" };
  }

  async retryFailed(actor: User, requestedGroupId?: string) {
    const groupId = this.groupId(actor, requestedGroupId);
    const group = await this.db.group.findUniqueOrThrow({ where: { id: groupId } });
    requireThat(group.driveBackupFolderId && group.driveBackupEnabledAt, "Nhóm chưa bật sao lưu Drive.");
    const retried = await this.db.document.updateMany({ where: {
      application: { jobGroup: { group: { id: groupId, driveBackupFolderId: group.driveBackupFolderId,
        driveBackupEnabledAt: group.driveBackupEnabledAt } } },
      createdAt: { gte: group.driveBackupEnabledAt },
      driveBackupCompletedAt: null, driveBackupError: { not: null },
    }, data: { driveBackupRetryAt: null, driveBackupError: null } });
    return { queued: retried.count };
  }

  async setFolder(actor: User, input: unknown, requestedGroupId?: string) {
    const groupId = this.groupId(actor, requestedGroupId);
    const admin = actor.role === "ADMIN";
    const activeLead = { role: "HR_LEAD" as const, status: "ACTIVE" as const, groupId };
    const { url: link, carryPending } = parse(z.object({ url: z.string().max(2048), carryPending: z.boolean().optional() }), input);
    if (typeof link === "string" && !link.trim()) {
      const cleared = await this.db.group.updateMany({
        where: { id: groupId, ...(admin ? {} : { users: { some: { ...activeLead, id: actor.id } } }) },
        data: { driveBackupEnabledAt: null, driveBackupFolderId: null, driveBackupAccountId: null },
      });
      requireThat(cleared.count === 1, "Cấu hình nhóm đã thay đổi. Hãy thử lại.", "conflict");
      return { folderId: null };
    }
    const folderId = driveFolderId(link);
    requireThat(folderId, "Dán đường dẫn thư mục Google Drive hợp lệ.");
    const account = admin
      ? await this.db.googleAccount.findFirst({
          where: { user: activeLead, status: "CONNECTED", scopes: { has: DRIVE_BACKUP_SCOPE } },
        })
      : await this.oauth.own(actor);
    requireThat(account && account.status === "CONNECTED" && account.scopes.includes(DRIVE_BACKUP_SCOPE),
      "Hãy kết nối Google Drive trước.", "conflict");
    const drive = google.drive({ version: "v3", auth: await this.oauth.auth(account) });
    const folder = await drive.files.get({
      fileId: folderId,
      fields: "id,mimeType,trashed,isAppAuthorized,capabilities(canAddChildren)",
      supportsAllDrives: true,
    }, requestOptions).then(({ data }) => data).catch(() => null);
    requireThat(folder && !folder.trashed && folder.mimeType === "application/vnd.google-apps.folder" &&
      folder.isAppAuthorized && folder.capabilities?.canAddChildren,
      "HireFlow chưa có quyền ghi vào thư mục này. Hãy cấp quyền chỉnh sửa cho tài khoản đã kết nối và chọn đúng thư mục bằng Google Picker.", "conflict");
    await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${groupId}::uuid FOR UPDATE`;
      const group = await tx.group.findUniqueOrThrow({ where: { id: groupId } });
      if (group.driveBackupFolderId !== folderId) {
        const running = await tx.document.count({ where: {
          application: { jobGroup: { groupId } },
          driveBackupCompletedAt: null, driveBackupError: null,
          driveBackupRetryAt: { gt: new Date() },
        } });
        requireThat(!running, "Đang sao lưu CV. Hãy đợi tác vụ hoàn tất rồi đổi thư mục.", "conflict");
      }
      const updated = await tx.group.updateMany({
        where: { id: groupId, users: { some: { ...activeLead, id: account.userId } } },
        data: { driveBackupFolderId: folderId, driveBackupAccountId: account.id,
          driveBackupEnabledAt: group.driveBackupFolderId && group.driveBackupFolderId !== folderId && !carryPending
            ? new Date() : group.driveBackupEnabledAt ?? new Date() },
      });
      requireThat(updated.count === 1, "Cấu hình nhóm đã thay đổi. Hãy thử lại.", "conflict");
    });
    return { folderId };
  }

  private async reserveId(drive: drive_v3.Drive) {
    const { data } = await drive.files.generateIds(
      { count: 1, space: "drive", type: "files" },
      requestOptions,
    );
    const id = data.ids?.[0];
    if (!id) throw new Error("Drive returned no file ID");
    return id;
  }

  private async syncGroup(
    group: Group,
    config: Awaited<ReturnType<GoogleService["settings"]>>,
  ) {
    const { driveBackupEnabledAt: enabledAt, driveBackupFolderId: folderId } = group;
    if (!enabledAt || !folderId || !group.driveBackupAccountId) return;
    const accounts = await this.db.googleAccount.findMany({
      where: {
        id: group.driveBackupAccountId ?? undefined,
        status: "CONNECTED",
        scopes: { has: DRIVE_BACKUP_SCOPE },
        user: { groupId: group.id, role: "HR_LEAD", status: "ACTIVE" },
      },
      orderBy: { id: "asc" },
      take: 2,
    });
    if (accounts.length !== 1) return;
    const account = accounts[0];
    const drive = google.drive({ version: "v3", auth: await this.oauth.auth(account) });
    try {
      const now = new Date();
      const documents = await this.db.document.findMany({
        where: {
          createdAt: { gte: enabledAt },
          driveBackupCompletedAt: null,
          storageKey: { not: { startsWith: "demo-metadata-only/" } },
          OR: [{ driveBackupRetryAt: null }, { driveBackupRetryAt: { lte: now } }],
          application: { jobGroup: { groupId: group.id } },
        },
        orderBy: { createdAt: "asc" },
        take: 10,
      });
      for (const document of documents) {
        try {
          await this.copyDocument(drive, folderId, group.id, enabledAt, document, config);
        } catch (error) {
          if (await this.oauth.recordAuthorizationFailure(account, error)) break;
          this.logger.warn(`Drive CV backup will retry for document ${document.id}`);
        }
      }
    } catch (error) {
      await this.oauth.recordAuthorizationFailure(account, error);
      throw error;
    }
  }

  private async copyDocument(
    drive: drive_v3.Drive,
    folderId: string,
    groupId: string,
    enabledAt: Date,
    document: Document,
    config: Awaited<ReturnType<GoogleService["settings"]>>,
  ) {
    const sameDestination = !document.driveBackupDestinationId || document.driveBackupDestinationId === folderId;
    const fileId = (sameDestination ? document.driveBackupFileId : null) ?? await this.reserveId(drive);
    const now = new Date();
    const claimed = await this.db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Group" WHERE id = ${groupId}::uuid FOR UPDATE`;
      return tx.document.updateMany({
        where: {
          id: document.id,
          driveBackupCompletedAt: null,
          driveBackupFileId: document.driveBackupFileId,
          OR: [{ driveBackupRetryAt: null }, { driveBackupRetryAt: { lte: now } }],
          application: { jobGroup: { group: { id: groupId, driveBackupEnabledAt: enabledAt, driveBackupFolderId: folderId } } },
        },
        data: { driveBackupFileId: fileId, driveBackupDestinationId: folderId, driveBackupError: null,
          driveBackupRetryAt: new Date(now.valueOf() + retryDelay) },
      });
    });
    if (!claimed.count) return;
    let readingSource = true;
    try {
      const url = cloud.utils.private_download_url(document.storageKey, "", {
        ...cloudOptions(config),
        resource_type: "raw",
        type: "authenticated",
        expires_at: Math.floor(Date.now() / 1000) + 60,
      });
      const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(15_000) });
      if (!response.ok || !response.body) throw new Error("Cloudinary download failed");
      const chunks: Uint8Array[] = [];
      let size = 0;
      for await (const chunk of Readable.fromWeb(response.body as import("node:stream/web").ReadableStream)) {
        size += chunk.length;
        if (size > cvLimit) throw new Error("CV exceeds size limit");
        chunks.push(chunk);
      }
      const bytes = Buffer.concat(chunks);
      if (size !== document.size || createHash("sha256").update(bytes).digest("hex") !== document.sha256)
        throw new Error("CV integrity check failed");
      readingSource = false;
      try {
        await drive.files.create({
          requestBody: { id: fileId, name: document.fileName, parents: [folderId] },
          media: { mimeType: document.mimeType, body: Readable.from([bytes]) },
          fields: "id",
          supportsAllDrives: true,
        }, requestOptions);
      } catch (error) {
        if (status(error) !== 409) throw error;
        const { data } = await drive.files.get({ fileId, fields: "parents,trashed,size", supportsAllDrives: true }, requestOptions);
        if (data.trashed || !data.parents?.includes(folderId) || Number(data.size) !== size) throw error;
      }
      await this.db.document.updateMany({
        where: { id: document.id, driveBackupFileId: fileId, driveBackupDestinationId: folderId },
        data: { driveBackupCompletedAt: new Date(), driveBackupRetryAt: null, driveBackupError: null },
      });
    } catch (error) {
      const reason = readingSource
        ? "Không đọc được CV gốc từ Cloudinary."
        : status(error) === 403 || status(error) === 404
          ? "Google Drive từ chối ghi. Hãy kiểm tra quyền chỉnh sửa thư mục."
          : "Không thể lưu CV lên Google Drive. Hệ thống sẽ thử lại.";
      await this.db.document.updateMany({
        where: { id: document.id, driveBackupFileId: fileId, driveBackupDestinationId: folderId, driveBackupCompletedAt: null },
        data: { driveBackupError: reason },
      });
      throw error;
    }
  }
}
