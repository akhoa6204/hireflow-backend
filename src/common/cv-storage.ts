import { v2 as cloud } from "cloudinary";
import { createHash } from "crypto";
import { requireThat } from "./core";
import { cvContentType } from "./cv-content";

import { ConfigValues, inheritedConfig } from "./system-config-registry";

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
export const cvLimit = 5 * 1024 * 1024;

export async function storeCv(
  intakeId: string,
  name: string,
  buf: Buffer,
  values?: ConfigValues,
) {
  requireThat(buf.length > 0 && buf.length <= cvLimit, "CV size invalid");
  const mimeType = cvContentType(name, buf);
  requireThat(mimeType, "CV format invalid");
  const options = cloudOptions(values);
  const sha = createHash("sha256").update(buf).digest("hex");
  const key = `hireflow/${intakeId}/${sha}`;
  await new Promise<void>((resolve, reject) => {
    const stream = cloud.uploader.upload_stream(
      {
        ...options,
        public_id: key,
        resource_type: "raw",
        type: "authenticated",
        overwrite: false,
      },
      (err) => (err ? reject(new Error("CV upload failed")) : resolve()),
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

export function removeCv(storageKey: string, values?: ConfigValues) {
  return cloud.uploader.destroy(storageKey, {
    ...cloudOptions(values),
    resource_type: "raw",
    type: "authenticated",
  });
}
