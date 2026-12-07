import { BadGatewayException } from "@nestjs/common";
import { v2 as cloud } from "cloudinary";
import { createHash, randomUUID } from "node:crypto";
import { parse, requireThat } from "./core";
import { cvContentType, PDF_MIME } from "./cv-content";
import {
  cloudinaryRootFolder,
  type ConfigValues,
  inheritedConfig,
} from "./system-config-registry";

export function cloudOptions(values: ConfigValues = inheritedConfig()) {
  requireThat(
    values.CLOUDINARY_ENABLED &&
      values.CLOUDINARY_CLOUD_NAME &&
      values.CLOUDINARY_API_KEY &&
      values.CLOUDINARY_API_SECRET,
    "Cloudinary not configured",
  );
  return {
    cloud_name: String(values.CLOUDINARY_CLOUD_NAME),
    api_key: String(values.CLOUDINARY_API_KEY),
    api_secret: String(values.CLOUDINARY_API_SECRET),
    secure: true,
  };
}

export type CloudinaryFolderMode = "dynamic" | "fixed";
export type DocumentCategory =
  | "resumes"
  | "attachments"
  | "avatars"
  | "certificates"
  | "offer-letters";

let folderModeCache: {
  credentialsHash: string;
  expiresAt: number;
  mode: Promise<CloudinaryFolderMode>;
} | undefined;

export function cloudinaryFolderMode(values: ConfigValues) {
  const options = cloudOptions(values);
  const credentialsHash = createHash("sha256")
    .update(JSON.stringify(options))
    .digest("hex");
  if (folderModeCache?.credentialsHash === credentialsHash && folderModeCache.expiresAt > Date.now())
    return folderModeCache.mode;

  const mode = readFolderMode(options).catch((error) => {
    if (folderModeCache?.mode === mode) folderModeCache = undefined;
    throw error;
  });
  folderModeCache = { credentialsHash, expiresAt: Date.now() + 300_000, mode };
  return mode;
}

async function readFolderMode(options: ReturnType<typeof cloudOptions>): Promise<CloudinaryFolderMode> {
  const credentials = Buffer.from(`${options.api_key}:${options.api_secret}`).toString("base64");
  try {
    const response = await fetch(
      `https://api.cloudinary.com/v1_1/${encodeURIComponent(options.cloud_name)}/config?settings=true`,
      {
        headers: { Authorization: `Basic ${credentials}` },
        redirect: "error",
        signal: AbortSignal.timeout(8000),
      },
    );
    if (response.ok) {
      const result = await response.json() as { settings?: { folder_mode?: unknown } };
      const mode = result.settings?.folder_mode;
      if (mode === "fixed" || mode === "dynamic") return mode;
    }
  } catch {
    // Provider errors can include credential-bearing request details.
  }
  throw new BadGatewayException("Không xác định được chế độ thư mục Cloudinary.");
}

const folderDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Ho_Chi_Minh",
  year: "numeric",
  month: "2-digit",
});

export function cloudinaryStorageEnvironment() {
  return process.env.NODE_ENV === "production" ? "production" : "development";
}

export function cloudinaryDocumentFolder(
  values: ConfigValues,
  category: DocumentCategory,
  date = new Date(),
) {
  const root = parse(cloudinaryRootFolder, values.CLOUDINARY_ROOT_FOLDER);
  const folder = `${root}/${cloudinaryStorageEnvironment()}/${category}`;
  if (category !== "resumes" && category !== "attachments") return folder;
  const parts = folderDate.formatToParts(date);
  const year = parts.find((part) => part.type === "year")!.value;
  const month = parts.find((part) => part.type === "month")!.value;
  return `${folder}/${year}/${month}`;
}

export const cvLimit = 5 * 1024 * 1024;

export async function storeCv(
  name: string,
  buf: Buffer,
  values: ConfigValues = inheritedConfig(),
) {
  requireThat(buf.length > 0 && buf.length <= cvLimit, "CV size invalid");
  const mimeType = cvContentType(name, buf);
  requireThat(mimeType, "CV format invalid");
  const folder = cloudinaryDocumentFolder(values, "resumes");
  const mode = await cloudinaryFolderMode(values);
  const sha = createHash("sha256").update(buf).digest("hex");
  const extension = mimeType === PDF_MIME ? "pdf" : "docx";
  const storageKey = await new Promise<string>((resolve, reject) => {
    const stream = cloud.uploader.upload_stream(
      {
        ...cloudOptions(values),
        ...(mode === "dynamic"
          ? { asset_folder: folder, use_asset_folder_as_public_id_prefix: false }
          : { folder }),
        public_id: `${randomUUID()}.${extension}`,
        resource_type: "raw",
        type: "authenticated",
        overwrite: false,
      },
      (error, result) => {
        if (error || !result?.public_id) reject(new Error("CV upload failed"));
        else resolve(result.public_id);
      },
    );
    stream.on("error", () => reject(new Error("CV upload failed")));
    stream.end(buf);
  });
  return { storageKey, fileName: name, mimeType, size: buf.length, sha256: sha };
}

export async function removeCv(storageKey: string, values?: ConfigValues) {
  const result = await cloud.uploader.destroy(storageKey, {
    ...cloudOptions(values),
    resource_type: "raw",
    type: "authenticated",
    invalidate: true,
  });
  if (result.result !== "ok" && result.result !== "not found")
    throw new Error("CV deletion failed");
  return result;
}
