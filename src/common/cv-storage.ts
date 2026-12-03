import { v2 as cloud } from "cloudinary";
import { createHash } from "crypto";
import { requireThat } from "./core";
import { cvContentType } from "./cv-content";

export function cloudConfig() {
  requireThat(
    process.env.CLOUDINARY_CLOUD_NAME &&
      process.env.CLOUDINARY_API_KEY &&
      process.env.CLOUDINARY_API_SECRET,
    "Cloudinary not configured",
  );
  cloud.config({
    cloud_name: process.env.CLOUDINARY_CLOUD_NAME,
    api_key: process.env.CLOUDINARY_API_KEY,
    api_secret: process.env.CLOUDINARY_API_SECRET,
    secure: true,
  });
}
export const cvLimit = 5 * 1024 * 1024;

export async function storeCv(intakeId: string, name: string, buf: Buffer) {
  requireThat(buf.length > 0 && buf.length <= cvLimit, "CV size invalid");
  const mimeType = cvContentType(name, buf);
  requireThat(mimeType, "CV format invalid");
  cloudConfig();
  const sha = createHash("sha256").update(buf).digest("hex");
  const key = `hireflow/${intakeId}/${sha}`;
  await new Promise<void>((resolve, reject) => {
    const stream = cloud.uploader.upload_stream(
      {
        public_id: key,
        resource_type: "raw",
        type: "authenticated",
        overwrite: false,
      },
      (err) =>
        err ? reject(new Error("CV upload failed")) : resolve(),
    );
    stream.end(buf);
  });
  return {
    storageKey: key,
    fileName: name,
    mimeType,
    size: buf.length,
    sha256: sha,
  };
}

export function removeCv(storageKey: string) {
  return cloud.uploader.destroy(storageKey, { resource_type: "raw", type: "authenticated" });
}
