require("dotenv/config");

const all = keys => keys.every(key => Boolean(process.env[key]?.trim()));
const report = {
  googleOAuthConfigured: all(["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"]),
  cloudinaryConfigured: all(["CLOUDINARY_CLOUD_NAME", "CLOUDINARY_API_KEY", "CLOUDINARY_API_SECRET"]),
  smtpFieldsPresent: all(["SMTP_HOST", "SMTP_FROM"]),
  encryptionKeyValid: /^[a-f0-9]{64}$/i.test(process.env.TOKEN_ENCRYPTION_KEY || ""),
  syncEnabled: process.env.SYNC_ENABLED === "true",
};
console.log(JSON.stringify(report, null, 2));
