import { Injectable } from "@nestjs/common";
import nodemailer from "nodemailer";
import { cloudinaryFolderMode, cloudinaryStorageEnvironment } from "../common/cv-storage";
import { ConfigValues } from "../common/system-config-registry";
import { integrationReady, SystemConfigService } from "./system-config.service";

export function smtpTransport(values: ConfigValues) {
  return nodemailer.createTransport({
    host: String(values.SMTP_HOST),
    port: Number(values.SMTP_PORT),
    secure: Number(values.SMTP_PORT) === 465,
    requireTLS: Boolean(values.SMTP_USER) && Number(values.SMTP_PORT) !== 465,
    auth: values.SMTP_USER
      ? { user: String(values.SMTP_USER), pass: String(values.SMTP_PASS) }
      : undefined,
    connectionTimeout: 8000,
    greetingTimeout: 8000,
    socketTimeout: 10000,
  });
}

@Injectable()
export class IntegrationCheckService {
  constructor(private readonly config: SystemConfigService) {}

  async status() {
    const values = await this.config.snapshot();
    const cloudinaryConfigured = integrationReady("cloudinary", values);
    const folderMode = values.CLOUDINARY_ENABLED && cloudinaryConfigured
      ? await cloudinaryFolderMode(values).catch(() => null)
      : null;
    return {
      google: {
        enabled: values.GOOGLE_ENABLED,
        configured: integrationReady("google", values),
        inboxSync: values.SYNC_ENABLED,
        calendarSync: values.CALENDAR_SYNC_ENABLED,
      },
      cloudinary: {
        enabled: values.CLOUDINARY_ENABLED,
        configured: cloudinaryConfigured,
        folderMode,
        storageEnvironment: cloudinaryStorageEnvironment(),
      },
      smtp: {
        enabled: values.SMTP_ENABLED,
        configured: integrationReady("smtp", values),
      },
    };
  }

  async test(category: "google" | "cloudinary" | "smtp", values: ConfigValues) {
    if (!integrationReady(category, values))
      return { ok: false, message: "Cấu hình chưa đầy đủ." };
    try {
      if (category === "smtp") {
        // A probe verifies SMTP/TLS without sending a message.
        const transport = smtpTransport(values);
        try {
          await transport.verify();
        } finally {
          transport.close();
        }
      } else if (category === "cloudinary") {
        const folderMode = await cloudinaryFolderMode({
          ...values,
          CLOUDINARY_ENABLED: true,
        });
        return {
          ok: true,
          message: `Cloudinary đã kết nối. Chế độ thư mục ${folderMode === "dynamic" ? "Dynamic" : "Fixed"}.`,
        };
      } else {
        // A deliberately invalid authorization code cannot create or modify an HR connection.
        const response = await fetch("https://oauth2.googleapis.com/token", {
          method: "POST",
          body: new URLSearchParams({
            client_id: String(values.GOOGLE_CLIENT_ID),
            client_secret: String(values.GOOGLE_CLIENT_SECRET),
            redirect_uri: String(values.GOOGLE_REDIRECT_URI),
            grant_type: "authorization_code",
            code: "hireflow-validation-only",
          }),
          redirect: "error",
          signal: AbortSignal.timeout(8000),
        });
        const result = (await response.json()) as { error?: string };
        return result.error === "invalid_grant"
          ? {
              ok: true,
              message:
                "Google đã nhận OAuth client. Dùng luồng kết nối của HR để kiểm tra callback và quyền Gmail, Forms, Drive, Calendar.",
            }
          : { ok: false, message: "Google chưa xác nhận OAuth client." };
      }
      return { ok: true, message: "Kết nối thành công." };
    } catch {
      return {
        ok: false,
        message: "Không thể kết nối dịch vụ với cấu hình này.",
      };
    }
  }
}
