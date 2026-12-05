const MAX_CV = 5 * 1024 * 1024;
const MAX_INFLATED_DOCX = 32 * 1024 * 1024;
const REQUIRED = ["[Content_Types].xml", "_rels/.rels", "word/document.xml"];

function docxDirectory(bytes: Buffer) {
  if (bytes.length < 52 || bytes.readUInt32LE(0) !== 0x04034b50) return false;
  let end = bytes.length - 22;
  const minimum = Math.max(0, end - 65_535);
  for (; end >= minimum; end--) {
    if (
      bytes.readUInt32LE(end) === 0x06054b50 &&
      end + 22 + bytes.readUInt16LE(end + 20) === bytes.length
    )
      break;
  }
  if (
    end < minimum ||
    bytes.readUInt16LE(end + 4) ||
    bytes.readUInt16LE(end + 6)
  )
    return false;
  const entries = bytes.readUInt16LE(end + 10);
  const directorySize = bytes.readUInt32LE(end + 12);
  const directory = bytes.readUInt32LE(end + 16);
  if (
    !entries ||
    entries > 1000 ||
    entries !== bytes.readUInt16LE(end + 8) ||
    directory + directorySize !== end
  )
    return false;
  const names = new Set<string>();
  let cursor = directory,
    total = 0;
  for (let i = 0; i < entries; i++) {
    if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50)
      return false;
    const flags = bytes.readUInt16LE(cursor + 8);
    const method = bytes.readUInt16LE(cursor + 10);
    const compressed = bytes.readUInt32LE(cursor + 20);
    const inflated = bytes.readUInt32LE(cursor + 24);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const local = bytes.readUInt32LE(cursor + 42);
    const next =
      cursor +
      46 +
      nameLength +
      bytes.readUInt16LE(cursor + 30) +
      bytes.readUInt16LE(cursor + 32);
    if (
      next > end ||
      flags & 1 ||
      ![0, 8].includes(method) ||
      local + 30 > directory ||
      bytes.readUInt32LE(local) !== 0x04034b50
    )
      return false;
    const name = bytes.toString("utf8", cursor + 46, cursor + 46 + nameLength);
    const localNameLength = bytes.readUInt16LE(local + 26);
    const dataStart =
      local + 30 + localNameLength + bytes.readUInt16LE(local + 28);
    if (
      dataStart + compressed > directory ||
      name !==
        bytes.toString("utf8", local + 30, local + 30 + localNameLength) ||
      name.startsWith("/") ||
      name.includes("\\") ||
      name.includes("\0") ||
      name.split("/").includes("..") ||
      /(^|\/)vbaProject\.bin$/i.test(name) ||
      names.has(name)
    )
      return false;
    names.add(name);
    total += inflated;
    if (total > MAX_INFLATED_DOCX) return false;
    cursor = next;
  }
  return cursor === end && REQUIRED.every((name) => names.has(name));
}

export const PDF_MIME = "application/pdf";
export const DOCX_MIME =
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

export function cvContentType(fileName: string, bytes: Buffer) {
  if (!bytes.length || bytes.length > MAX_CV) return undefined;
  const name = fileName.toLowerCase();
  if (
    name.endsWith(".pdf") &&
    /^[\x00\t\n\f\r ]*%PDF-\d\.\d(?:\r\n?|\n)/.test(
      bytes.toString("latin1", 0, 1024),
    ) &&
    bytes.subarray(-1024).toString().includes("%%EOF")
  )
    return PDF_MIME;
  if (name.endsWith(".docx") && docxDirectory(bytes)) return DOCX_MIME;
  return undefined;
}
