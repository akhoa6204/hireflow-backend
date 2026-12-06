const maxBytes = 64 * 1024;
export const emailLogoMaxLength = Math.ceil(maxBytes / 3) * 4;
const signature = Buffer.from("89504e470d0a1a0a", "hex");

export function decodeEmailLogo(value: string) {
  if (!value || value.length > emailLogoMaxLength || !/^[A-Za-z0-9+/]+={0,2}$/.test(value))
    return undefined;

  const content = Buffer.from(value, "base64");
  if (content.length < 45 || content.length > maxBytes || content.toString("base64") !== value)
    return undefined;
  if (!content.subarray(0, 8).equals(signature) ||
      content.readUInt32BE(8) !== 13 ||
      content.toString("ascii", 12, 16) !== "IHDR" ||
      !content.subarray(-12).equals(Buffer.from("0000000049454e44ae426082", "hex")))
    return undefined;

  const width = content.readUInt32BE(16);
  const height = content.readUInt32BE(20);
  if (!width || !height || width > 1024 || height > 1024) return undefined;
  const scale = 44 / Math.max(width, height);
  return {
    content,
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}
