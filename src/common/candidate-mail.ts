import { ConfigValues, inheritedConfig } from "./system-config-registry";
import { decodeEmailLogo } from "./email-logo";
import { join } from "node:path";
import nodemailer from "nodemailer";

const composer = nodemailer.createTransport({
  streamTransport: true,
  buffer: true,
  newline: "windows",
  disableUrlAccess: true,
});

export function hiringCompanyName(values: ConfigValues = inheritedConfig()) {
  return String(values.COMPANY_NAME).trim() || "HireFlow";
}

export function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function candidateInterviewSchedule(
  interview: {
    startAt: Date;
    endAt: Date;
    meetLink: string | null;
    location: string | null;
  },
  jobTitle: string,
) {
  const timezone = "Asia/Ho_Chi_Minh";
  const time = new Intl.DateTimeFormat("vi-VN", {
    timeStyle: "short",
    timeZone: timezone,
  });
  const date = new Intl.DateTimeFormat("vi-VN", {
    dateStyle: "full",
    timeZone: timezone,
  });
  const formatUtc = (value: Date) =>
    value.toISOString().replace(/[-:]|\.\d{3}/g, "");
  const url = new URL("https://calendar.google.com/calendar/render");
  const location = interview.meetLink || interview.location || "";
  url.search = new URLSearchParams({
    action: "TEMPLATE",
    text: `Phỏng vấn · ${jobTitle}`,
    dates: `${formatUtc(interview.startAt)}/${formatUtc(interview.endAt)}`,
    ctz: timezone,
    location,
  }).toString();
  return {
    date: date.format(interview.startAt),
    time: `${time.formatRange(interview.startAt, interview.endAt)} (giờ Việt Nam)`,
    location,
    calendarUrl: url.href,
    meetUrl: interview.meetLink?.startsWith("https://meet.google.com/")
      ? interview.meetLink
      : undefined,
  };
}

type InterviewSchedule = ReturnType<typeof candidateInterviewSchedule>;

export async function brandedCandidateMail(
  message: {
    to: string;
    from: string;
    subject: string;
    body: string;
    inReplyTo?: string;
    references?: string;
    schedule?: InterviewSchedule;
  },
  values: ConfigValues = inheritedConfig(),
) {
  const company = hiringCompanyName(values);
  const logoId = "hireflow-logo@branding";
  const customLogo = decodeEmailLogo(String(values.COMPANY_EMAIL_LOGO));
  const address = String(values.COMPANY_ADDRESS).trim();
  const phone = String(values.COMPANY_PHONE).trim();
  const website = String(values.COMPANY_WEBSITE).trim();
  const signatureLines = [address, phone, message.from, website].filter(
    (line): line is string => Boolean(line),
  );
  const paragraphHtml = (paragraph: string) =>
    paragraph
      .split(/(https?:\/\/[^\s<>"']+)/g)
      .map((part, index) => {
        if (index % 2 === 0) return escapeHtml(part).replace(/\r?\n/g, "<br>");
        const url = part.replace(/[.,;:!?]+$/, "");
        return `<a href="${escapeHtml(url)}" style="color:#1155cc">${escapeHtml(url)}</a>${escapeHtml(part.slice(url.length))}`;
      })
      .join("");
  const bodyHtml = message.body
    .split(/\r?\n(?:[ \t]*\r?\n)+/)
    .map(
      (paragraph) =>
        `<p style="margin:0 0 14px">${paragraphHtml(paragraph)}</p>`,
    )
    .join("");
  const schedule = message.schedule;
  const calendarHtml = schedule
    ? `<p style="margin:0 0 14px">
    <strong>Lịch phỏng vấn</strong><br>${escapeHtml(schedule.date)} · ${escapeHtml(schedule.time)}
    ${schedule.location && !schedule.meetUrl ? `<br>${escapeHtml(schedule.location)}` : ""}<br>
    <a href="${escapeHtml(schedule.calendarUrl)}" style="color:#1155cc">Thêm vào Google Calendar</a>
    ${schedule.meetUrl ? ` · <a href="${escapeHtml(schedule.meetUrl)}" style="color:#1155cc">Mở Google Meet</a>` : ""}
  </p>`
    : "";
  const calendarText = schedule
    ? `\n\nLịch phỏng vấn: ${schedule.date}, ${schedule.time}\n${schedule.location ? schedule.location + "\n" : ""}Thêm vào Google Calendar: ${schedule.calendarUrl}`
    : "";
  const text = `${message.body}${calendarText}\n\n${[company, ...signatureLines].join("\n")}`;
  const replyTo = message.inReplyTo?.replace(/[\r\n]/g, "");
  const references = [message.references, replyTo]
    .filter(Boolean)
    .join(" ")
    .replace(/[\r\n]/g, "");
  const result = await composer.sendMail({
    from: { name: company, address: message.from },
    to: { name: "", address: message.to },
    subject: message.subject,
    text,
    html: `<!doctype html><html lang="vi"><body style="margin:0;color:#202124;font:14px/1.55 Arial,sans-serif">
      <div style="overflow-wrap:anywhere">${bodyHtml}${calendarHtml}</div>
      <table role="presentation" cellspacing="0" cellpadding="0" style="margin-top:18px;font:13px/1.5 Arial,sans-serif"><tr>
        <td style="padding-right:12px;vertical-align:top"><img src="cid:${logoId}" width="${customLogo?.width ?? 44}" height="${customLogo?.height ?? 44}" alt="" style="display:block"></td>
        <td style="padding-left:12px;border-left:2px solid #0f766e;vertical-align:top">
          <strong style="color:#102536">${escapeHtml(company)}</strong>
          ${signatureLines.map((line) => `<br>${line === message.from ? `<a href="mailto:${escapeHtml(message.from)}" style="color:#1155cc">${escapeHtml(line)}</a>` : paragraphHtml(line)}`).join("")}
        </td>
      </tr></table>
    </body></html>`,
    inReplyTo: replyTo,
    references: references || undefined,
    attachments: [
      {
        filename: "hireflow-logo.png",
        ...(customLogo
          ? { content: customLogo.content }
          : { path: join(__dirname, "../assets/hireflow-mail-logo.png") }),
        cid: logoId,
        contentType: "image/png",
        contentDisposition: "inline",
      },
    ],
  });
  if (!Buffer.isBuffer(result.message))
    throw new Error("Expected a buffered email message");
  return result.message.toString("base64url");
}
