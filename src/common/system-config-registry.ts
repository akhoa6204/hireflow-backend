import { z } from "zod";
import { decodeEmailLogo, emailLogoMaxLength } from "./email-logo";

export const categories = [
  "google",
  "cloudinary",
  "smtp",
  "company",
  "system",
] as const;
export type ConfigCategory = (typeof categories)[number];

function field(
  category: ConfigCategory,
  description: string,
  schema: z.ZodType,
  defaultValue: string | boolean | number = "",
  isSensitive = false,
) {
  return {
    category,
    description,
    schema,
    defaultValue,
    isSensitive,
    dataType: typeof defaultValue,
  };
}
const plain = z
  .string()
  .trim()
  .max(500)
  .regex(/^[^\r\n\0]*$/);
const sensitive = z
  .string()
  .max(2048)
  .regex(/^[^\r\n\0]*$/);
const web = plain.refine((value) => {
  if (!value) return true;
  try {
    const url = new URL(value);
    return (
      ["https:", "http:"].includes(url.protocol) &&
      !url.username &&
      !url.password
    );
  } catch {
    return false;
  }
});
const host = plain.regex(/^(?:[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?)?$/i);
export const cloudinaryRootFolder = z.string().trim().min(1).max(120)
  .regex(/^[a-z0-9_-]+(?:\/[a-z0-9_-]+)*$/i);

export const registry = {
  GOOGLE_CLIENT_ID: field("google", "Google OAuth Client ID", plain),
  GOOGLE_CLIENT_SECRET: field(
    "google",
    "Google OAuth Client Secret",
    sensitive,
    "",
    true,
  ),
  GOOGLE_REDIRECT_URI: field("google", "URL callback OAuth", web),
  GOOGLE_PICKER_PROJECT_NUMBER: field(
    "google",
    "Google Picker · Project Number",
    plain.regex(/^\d*$/, "Project Number chỉ gồm chữ số."),
  ),
  GOOGLE_PICKER_API_KEY: field("google", "Google Picker · API Key", sensitive.trim(), "", true),
  CLOUDINARY_CLOUD_NAME: field(
    "cloudinary",
    "Tên Cloudinary cloud",
    plain.regex(/^[a-z0-9_-]*$/i),
  ),
  CLOUDINARY_API_KEY: field(
    "cloudinary",
    "Cloudinary API Key",
    sensitive,
    "",
    true,
  ),
  CLOUDINARY_API_SECRET: field(
    "cloudinary",
    "Cloudinary API Secret",
    sensitive,
    "",
    true,
  ),
  CLOUDINARY_ROOT_FOLDER: field(
    "cloudinary",
    "Thư mục gốc lưu tài liệu",
    cloudinaryRootFolder,
    "hrflow",
  ),
  SMTP_HOST: field("smtp", "Máy chủ SMTP", host),
  SMTP_PORT: field(
    "smtp",
    "Cổng SMTP",
    z.number().int().min(1).max(65535),
    587,
  ),
  SMTP_USER: field("smtp", "Tài khoản SMTP", sensitive, "", true),
  SMTP_PASS: field("smtp", "Mật khẩu SMTP", sensitive, "", true),
  SMTP_FROM: field("smtp", "Địa chỉ gửi thư", plain),
  COMPANY_NAME: field("company", "Tên công ty", plain, "HireFlow"),
  COMPANY_ADDRESS: field("company", "Địa chỉ", plain),
  COMPANY_PHONE: field("company", "Điện thoại", plain),
  COMPANY_WEBSITE: field("company", "Website", web),
  COMPANY_EMAIL_LOGO: field(
    "company",
    "Logo chữ ký email ứng viên",
    z.string().max(emailLogoMaxLength).refine((value) => !value || !!decodeEmailLogo(value)),
  ),
  GOOGLE_ENABLED: field(
    "system",
    "Bật Google OAuth và tích hợp Google",
    z.boolean(),
    true,
  ),
  SYNC_ENABLED: field(
    "system",
    "Đồng bộ Gmail và Google Forms",
    z.boolean(),
    false,
  ),
  CALENDAR_SYNC_ENABLED: field(
    "system",
    "Đồng bộ phản hồi Google Calendar",
    z.boolean(),
    false,
  ),
  CLOUDINARY_ENABLED: field(
    "system",
    "Bật lưu và đọc CV từ Cloudinary",
    z.boolean(),
    true,
  ),
  SMTP_ENABLED: field("system", "Bật gửi thư qua SMTP", z.boolean(), true),
} as const;

export type ConfigKey = keyof typeof registry;
export type ConfigValues = {
  [K in ConfigKey]: (typeof registry)[K]["defaultValue"];
};
export const configKeys = Object.keys(registry) as ConfigKey[];

export function envValue(key: ConfigKey) {
  const field = registry[key];
  const raw =
    process.env[key] ??
    (key === "CALENDAR_SYNC_ENABLED" ? process.env.SYNC_ENABLED : undefined);
  if (raw === undefined || (raw === "" && field.dataType !== "string"))
    return field.defaultValue;
  if (field.dataType === "boolean") return raw === "true";
  if (field.dataType === "number") return Number(raw);
  return raw;
}

export function inheritedConfig() {
  return Object.fromEntries(
    configKeys.map((key) => [key, envValue(key)]),
  ) as ConfigValues;
}
