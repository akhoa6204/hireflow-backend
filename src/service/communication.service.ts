import { BadGatewayException, Injectable, Logger } from "@nestjs/common";
import { User, GoogleAccount, Intake, Prisma } from "@prisma/client";
import { Cron } from "@nestjs/schedule";
import { google } from "googleapis";
import type { forms_v1 } from "googleapis";
import { v2 as cloud } from "cloudinary";
import { z } from "zod";
import { createHash } from "crypto";
import {
  brandedCandidateMail,
  candidateInterviewSchedule,
  hiringCompanyName,
} from "../common/candidate-mail";
import {
  parse,
  id,
  text,
  email,
  page,
  requireThat,
  assigned,
  appAccess,
} from "../common/core";
import { GoogleService } from "../module/google";
import { IntakeService } from "../module/applications";

import { CommunicationRepository } from "../repo/communication.repository";
import {
  demoDocument,
  demoDocumentEnabled,
  localSampleDocumentsEnabled,
} from "../common/demo-document";
import { cvContentType, PDF_MIME } from "../common/cv-content";
import {
  ConfigValues,
  inheritedConfig,
} from "../common/system-config-registry";
import { SystemConfigService } from "./system-config.service";
import { cloudOptions, cvLimit, storeCv, removeCv } from "../common/cv-storage";
import type { Response } from "express";

function sendPrivateCv(
  res: Response,
  bytes: Buffer,
  mimeType: string,
  name: string,
  preview: boolean,
) {
  const fileName = name.replace(/[\r\n"\\]/g, "_");
  res.set("Cache-Control", "private, no-store");
  const encoded = encodeURIComponent(fileName).replace(
    /['()*]/g,
    (character) => "%" + character.charCodeAt(0).toString(16).toUpperCase(),
  );
  res.set(
    "Content-Disposition",
    `${preview ? "inline" : "attachment"}; filename*=UTF-8''${encoded}`,
  );
  return res.type(mimeType).send(bytes);
}
const formSchema = z.object({
  externalId: z.string().regex(/^[\w-]+$/),
  mode: z.enum(["SINGLE_JOB", "MULTIPLE_JOBS"]),
  fieldMapping: z.object({
    fullName: text,
    email: text,
    phone: text.optional(),
    cv: text,
    job: text.optional(),
    custom: z
      .array(z.object({ label: text.max(100), questionId: text.max(100) }))
      .max(25)
      .optional(),
  }),
  jobMappings: z
    .array(z.object({ optionValue: text, jobGroupId: id }))
    .min(1)
    .max(100),
  responseUrl: z.string().url().optional(),
});
const formUpdateSchema = formSchema.pick({
  fieldMapping: true,
  jobMappings: true,
  responseUrl: true,
});
function parts(p: any): any[] {
  return p ? [p, ...(p.parts || []).flatMap(parts)] : [];
}
function header(m: any, n: string) {
  return (
    (m.payload?.headers || []).find(
      (x: any) => x.name?.toLowerCase() === n.toLowerCase(),
    )?.value || ""
  );
}
function sender(s: string) {
  const m = s.match(/<([^<>]+)>/);
  return (m?.[1] || s).trim().toLowerCase();
}
function nameFrom(s: string) {
  return (
    s
      .replace(/<[^<>]+>/g, "")
      .replace(/^"|"$/g, "")
      .trim() || sender(s)
  );
}

function jobTitleWords(value: string) {
  return value.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
    .replace(/đ/g, "d").match(/[\p{L}\p{N}]+/gu) ?? [];
}

export function matchesJobTitle(subject: string, title: string) {
  const words = jobTitleWords(title);
  if (!words.length) return false;
  const normalized = jobTitleWords(subject).join(" ");
  if (` ${normalized} `.includes(` ${words.join(" ")} `)) return true;
  const bracket = /\[([^\]]{1,120})\]/.exec(subject);
  const applicationTitle = /(?:Ứng tuyển|ung tuyen|application(?: for)?)\s*[:：-]?\s*([^–—-]{1,120})(?:[–—-]|$)/iu.exec(subject);
  const titleHint = bracket?.[1] ?? applicationTitle?.[1];
  if (!titleHint) return false;
  const hint = jobTitleWords(titleHint);
  return hint.length > 0 && hint.every((word) => word.length >= 2) &&
    (hint.length >= 2 || (hint[0]?.length ?? 0) >= 4) &&
    words.some((_, start) => hint.every((word, index) => words[start + index]?.startsWith(word)));
}

@Injectable()
export class SourcesService {
  private busy = false;
  async syncOwnedForm(actor: User, formId: string) {
    requireThat(!this.busy, "A source sync is already running", "conflict");
    this.busy = true;
    try {
      const form = await this.repository.googleForm.findFirst({
        where: {
          id: formId,
          status: "CONNECTED",
          googleAccount: {
            ...(actor.role === "ADMIN" ? {} : { userId: actor.id }),
            status: "CONNECTED",
            user: { status: "ACTIVE", groupId: { not: null } },
          },
        },
        include: { mappings: true, googleAccount: { include: { user: true } } },
      });
      requireThat(form, "Connected form not found", "missing");
      try {
        await this.pollForm(form);
      } catch {
        await this.repository.googleForm.update({
          where: { id: form.id },
          data: { lastError: "SYNC_FAILED" },
        });
        throw new BadGatewayException("Google Form synchronization failed");
      }
      return this.repository.googleForm.findUniqueOrThrow({
        where: { id: formId },
        select: { id: true, status: true, lastSyncAt: true, lastError: true },
      });
    } finally {
      this.busy = false;
    }
  }
  constructor(
    private readonly repository: CommunicationRepository,
    private g: GoogleService,
    private intake: IntakeService,
    private readonly config?: SystemConfigService,
  ) {}
  async process(r: Intake, jg: string, attachmentIndex?: number) {
    const a = await this.repository.googleAccount.findUnique({
      where: { userId: r.sourceOwnerId },
    });
    requireThat(a, "Google account unavailable");
    const auth = await this.g.auth(a);
    const p = r.payload as any;
    const person = parse(
      z.object({
        email,
        fullName: text.max(200),
        phone: z.string().max(50).optional(),
      }),
      p.person,
    );
    let buf: Buffer;
    let name: string;
    if (r.source === "GMAIL") {
      const gmail = google.gmail({ version: "v1", auth });
      const m = await gmail.users.messages.get({
        userId: "me",
        id: r.externalRef,
        format: "full",
      });
      const f = parts(m.data.payload).filter(
        (x) => x.filename && /\.(pdf|docx)$/i.test(x.filename),
      )[
        attachmentIndex ??
          (Number.isInteger(p.attachmentIndex) ? p.attachmentIndex : 0)
      ];
      requireThat(f && f.body?.size <= cvLimit, "CV missing or too large");
      name = f.filename;
      const data = f.body.attachmentId
        ? (
            await gmail.users.messages.attachments.get({
              userId: "me",
              messageId: r.externalRef,
              id: f.body.attachmentId,
            })
          ).data.data
        : f.body.data;
      requireThat(data, "Attachment missing");
      buf = Buffer.from(data, "base64url");
    } else {
      requireThat(
        r.source === "GOOGLE_FORMS" && p.cv?.fileId,
        "Invalid form CV",
      );
      ({ name, buf } = await this.readFormCv(auth, p.cv.fileId));
    }
    const config = await this.config?.snapshot();
    const doc = await storeCv(name, buf, config);
    try {
      const result = await this.intake.importReceipt(r.id, jg, person, doc);
      if (
        "applicationId" in result &&
        result.applicationId &&
        r.source === "GMAIL"
      )
        await this.repository.emailMessage.updateMany({
          where: { googleAccountId: a.id, externalId: r.externalRef },
          data: {
            applicationId: result.applicationId,
            classification: "APPLICATION",
          },
        });
      return result;
    } finally {
      try {
        const saved = await this.repository.document.findUnique({
          where: { storageKey: doc.storageKey },
          select: { id: true },
        });
        if (!saved) await removeCv(doc.storageKey, config);
      } catch {
        Logger.warn(`Không thể xác nhận hoặc dọn tệp CV ${doc.storageKey}`, SourcesService.name);
      }
    }
  }
  async readFormCv(
    auth: Awaited<ReturnType<GoogleService["auth"]>>,
    fileId: string,
  ) {
    const drive = google.drive({ version: "v3", auth });
    const meta = (
      await drive.files.get({
        fileId: fileId,
        fields: "name,size,mimeType",
      })
    ).data;
    requireThat(
      meta.name && Number(meta.size) > 0 && Number(meta.size) <= cvLimit,
      "CV size invalid",
    );
    const file = await drive.files.get(
      { fileId: fileId, alt: "media" },
      { responseType: "arraybuffer" },
    );
    return {
      name: meta.name,
      mime: meta.mimeType || "",
      buf: Buffer.from(file.data as ArrayBuffer),
    };
  }

  async pollMail(a: GoogleAccount, groupId: string) {
    const auth = await this.g.auth(a);
    const gmail = google.gmail({ version: "v1", auth });
    await this.pollMailQuery(
      a,
      groupId,
      gmail,
      "newer_than:30d -in:sent",
      undefined,
      true,
    );
    if (a.mailQuery?.trim()) {
      await this.pollMailQuery(a, groupId, gmail, a.mailQuery.trim());
      return;
    }

    await this.pollMailQuery(a, groupId, gmail, "label:HireFlow");
    const allocations = await this.repository.jobGroup.findMany({
      where: {
        groupId,
        active: true,
        job: { status: "OPEN" },
      },
      select: { job: { select: { code: true, title: true } } },
    });
    const jobCodes = allocations
      .map(({ job }) => job.code.toUpperCase())
      .filter((code) => /^[A-Z0-9-]+$/.test(code));
    for (let index = 0; index < jobCodes.length; index += 20) {
      const codes = jobCodes.slice(index, index + 20);
      const subjects = codes.map((code) => `subject:"${code}"`).join(" ");
      await this.pollMailQuery(
        a,
        groupId,
        gmail,
        `has:attachment -in:sent {${subjects}}`,
        new Set(codes),
      );
    }
    const searchTerms = [...new Set([
      "Ứng tuyển", "ung tuyen", "application",
      ...allocations.flatMap(({ job }) => job.title?.match(/[\p{L}\p{N}]{3,}/gu)?.slice(0, 2) ?? []),
    ])];
    for (let start = 0; start < searchTerms.length; start += 20) {
      const terms = searchTerms.slice(start, start + 20)
        .map((term) => `subject:"${term}"`).join(" ");
      await this.pollMailQuery(a, groupId, gmail, `has:attachment -in:sent {${terms}}`,
        undefined, false, allocations.map(({ job }) => job.title));
    }

  }

  private async pollMailQuery(
    a: GoogleAccount,
    groupId: string,
    gmail: ReturnType<typeof google.gmail>,
    query: string,
    jobCodes?: ReadonlySet<string>,
    repliesOnly = false,
    jobTitles?: string[],
  ) {
    let cursor: string | undefined;
    do {
      const batch = await gmail.users.messages.list({
        userId: "me",
        q: query,
        maxResults: 100,
        pageToken: cursor,
      });
      for (const stub of batch.data.messages || []) {
        if (!stub.id) continue;
        if (
          await this.repository.emailMessage.findUnique({
            where: {
              googleAccountId_externalId: {
                googleAccountId: a.id,
                externalId: stub.id,
              },
            },
          })
        )
          continue;
        const findLinkedMessage = (threadId: string) =>
          this.repository.emailMessage.findFirst({
            where: {
              googleAccountId: a.id,
              threadId,
              applicationId: { not: null },
            },
          });
        const linked =
          repliesOnly && stub.threadId
            ? await findLinkedMessage(stub.threadId)
            : null;
        if (repliesOnly && !linked) continue;
        const message = (
          await gmail.users.messages.get({
            userId: "me",
            id: stub.id,
            format: "full",
          })
        ).data;
        const thread = message.threadId || stub.threadId || stub.id;
        const old = linked ?? (await findLinkedMessage(thread));
        const from = header(message, "From");
        const files = parts(message.payload).filter(
          (x) => x.filename && /\.(pdf|docx)$/i.test(x.filename),
        );
        const subject = String(header(message, "Subject") ?? "");
        const outgoing = (message.labelIds || []).includes("SENT");
        if (repliesOnly && outgoing) continue;
        if (
          jobCodes &&
          (outgoing ||
            !files.length ||
            !(subject.toUpperCase().match(/[A-Z0-9-]+/g) ?? []).some((code) =>
              jobCodes.has(code),
            ))
        )
          continue;
        if (jobTitles && (outgoing || !files.length || !jobTitles.some((title) => matchesJobTitle(subject, title))))
          continue;
        const plain = parts(message.payload).find(
          (x) => x.mimeType === "text/plain",
        );
        await this.repository.transaction(async (t) => {
          await t.emailMessage.create({
            data: {
              googleAccountId: a.id,
              externalId: stub.id!,
              threadId: thread,
              sender: from,
              recipients: [header(message, "To")],
              subject,
              rfcMessageId: header(message, "Message-ID"),
              inReplyTo: header(message, "In-Reply-To"),
              referencesHeader: header(message, "References"),
              body: plain?.body?.data
                ? Buffer.from(plain.body.data, "base64url")
                    .toString("utf8")
                    .slice(0, 50000)
                : null,
              direction: outgoing ? "OUTBOUND" : "INBOUND",
              classification: outgoing
                ? "HR_OUTBOUND"
                : old
                  ? "CANDIDATE_REPLY"
                  : files.length
                    ? "PENDING_REVIEW"
                    : "UNCLASSIFIED",
              receivedAt: new Date(Number(message.internalDate) || Date.now()),
              applicationId: old?.applicationId,
              attachmentMetadata: files.map((x) => ({
                filename: x.filename,
                size: x.body?.size,
              })),
            },
          });
          if (!outgoing && !old && files.length)
            await t.intake.upsert({
              where: { sourceKey: `mail:${a.id}:${stub.id}` },
              update: {},
              create: {
                source: "GMAIL",
                sourceKey: `mail:${a.id}:${stub.id}`,
                sourceOwnerId: a.userId,
                sourceGroupId: groupId,
                externalRef: stub.id!,
                status: "PENDING_REVIEW",
                payload: {
                  person: { email: sender(from), fullName: nameFrom(from) },
                  subject,
                },
              },
            });
        });
      }
      cursor = batch.data.nextPageToken || undefined;
    } while (cursor);
  }
  async pollForm(f: any) {
    const auth = await this.g.auth(f.googleAccount);
    const api = google.forms({ version: "v1", auth });
    const fields = f.fieldMapping as z.output<
      typeof formSchema
    >["fieldMapping"];
    let cursor: string | undefined;
    do {
      const batch = await api.forms.responses.list({
        formId: f.externalId,
        pageSize: 100,
        pageToken: cursor,
      });
      for (const response of batch.data.responses || []) {
        if (!response.responseId) continue;
        const key = `form:${f.id}:${response.responseId}`;
        const r = await this.repository.intake.findUnique({
          where: { sourceKey: key },
        });
        if (!r) {
          const answers = response.answers || {};
          const val = (q: string) =>
            answers[q]?.textAnswers?.answers?.[0]?.value || "";
          const options = fields.job
            ? answers[fields.job]?.textAnswers?.answers || []
            : [];
          const customAnswers = (fields.custom ?? []).flatMap(
            ({ label, questionId }) => {
              const values = (
                answers[questionId]?.textAnswers?.answers ?? []
              ).flatMap((answer) =>
                answer.value?.trim() ? [answer.value] : [],
              );
              return values.length ? [{ label, values }] : [];
            },
          );
          const opt =
            f.mode === "SINGLE_JOB"
              ? "__SINGLE__"
              : options.length === 1
                ? options[0].value
                : null;
          const map = f.mappings.find((x: any) => x.optionValue === opt);
          const cv = answers[fields.cv]?.fileUploadAnswers?.answers || [];
          const file = cv[0]
            ? {
                fileId: cv[0].fileId || null,
                fileName: cv[0].fileName || null,
                mimeType: cv[0].mimeType || null,
              }
            : null;
          const stored = await this.repository.transaction(async (tx) => {
            await tx.$queryRaw`SELECT id FROM "GoogleForm" WHERE id=${f.id}::uuid FOR UPDATE`;
            const connected = await tx.googleForm.findFirst({
              where: {
                id: f.id,
                status: "CONNECTED",
                googleAccountId: f.googleAccount.id,
                googleAccount: { user: { groupId: f.googleAccount.user.groupId, status: "ACTIVE" } },
              },
              select: { id: true },
            });
            if (!connected) return false;
            await tx.intake.create({
              data: {
                source: "GOOGLE_FORMS",
                sourceKey: key,
                sourceOwnerId: f.googleAccount.userId,
                sourceGroupId: f.googleAccount.user.groupId,
                externalRef: response.responseId!,
                status: map && cv.length === 1 ? "PENDING_REVIEW" : "EXCEPTION",
                selectedJobGroupId: map?.jobGroupId,
                payload: {
                  person: {
                    email: val(fields.email),
                    fullName: val(fields.fullName),
                    phone: fields.phone ? val(fields.phone) : "",
                  },
                  cv: file,
                  customAnswers,
                },
                mappingSnapshot: {
                  option: opt || null,
                  jobGroupId: map?.jobGroupId || null,
                },
              },
            });
            return true;
          });
          if (!stored) return;
        }
      }
      cursor = batch.data.nextPageToken || undefined;
    } while (cursor);
    await this.repository.googleForm.updateMany({
      where: { id: f.id, status: "CONNECTED", googleAccountId: f.googleAccount.id },
      data: { lastSyncAt: new Date(), lastError: null },
    });
  }
  @Cron("*/2 * * * *")
  async sync() {
    if (this.busy) return;
    const config = (await this.config?.snapshot()) ?? inheritedConfig();
    if (this.busy || !config.GOOGLE_ENABLED || !config.SYNC_ENABLED) return;
    this.busy = true;
    try {
      const accounts = await this.repository.googleAccount.findMany({
        where: {
          status: "CONNECTED",
          user: { status: "ACTIVE", groupId: { not: null } },
        },
        include: {
          user: true,
          forms: {
            where: { status: "CONNECTED" },
            include: { mappings: true },
          },
        },
      });
      for (const a of accounts) {
        try {
          await this.pollMail(a, a.user.groupId!);
        } catch (error) {
          if (await this.g.recordAuthorizationFailure(a, error)) continue;
        }
        for (const f of a.forms) {
          try {
            await this.pollForm({ ...f, googleAccount: a });
          } catch {
            await this.repository.googleForm.update({
              where: { id: f.id },
              data: { lastError: "SYNC_FAILED" },
            });
          }
        }
      }
    } finally {
      this.busy = false;
    }
  }
}

@Injectable()
export class SourcesServiceHttp {
  constructor(
    private readonly repository: CommunicationRepository,
    private g: GoogleService,
    private s: SourcesService,
    private readonly config?: SystemConfigService,
  ) {}

  async inspect(
    u: User,

    b: any,
  ) {
    const { editUrl } = parse(z.object({ editUrl: z.string().url() }), b);
    const url = new URL(editUrl);
    const m = url.pathname.match(/^\/forms\/d\/([\w-]+)\/edit\/?$/);
    requireThat(
      url.origin === "https://docs.google.com" && m,
      "Use Google Forms edit URL",
    );
    const a = await this.g.own(u);
    const api = google.forms({ version: "v1", auth: await this.g.auth(a) });
    return (await api.forms.get({ formId: m[1] })).data;
  }

  async list(u: User) {
    return this.repository.googleForm.findMany({
      where: { googleAccount: { userId: u.id } },
      include: { mappings: true },
    });
  }

  async teamForms(actor: User, query: unknown) {
    requireThat(
      actor.role === "ADMIN" || (actor.role === "HR_LEAD" && actor.groupId),
      "Group lead required",
      "forbidden",
    );
    const p = page(query);
    return this.repository.googleForm.findMany({
      where: actor.role === "ADMIN" ? {} : { googleAccount: { user: { groupId: actor.groupId } } },
      select: {
        id: true,
        title: true,
        status: true,
        lastSyncAt: true,
        lastError: true,
        googleAccount: { select: { user: { select: { fullName: true } } } },
      },
      orderBy: [{ lastSyncAt: "desc" }, { id: "desc" }],
      skip: (p.page - 1) * p.limit,
      take: p.limit,
    });
  }

  async formDetail(actor: User, formId: string) {
    parse(id, formId);
    const form = await this.repository.googleForm.findFirst({
      where: {
        id: formId,
        ...(actor.role === "ADMIN" ? {} : {
          googleAccount: actor.role === "HR_LEAD" && actor.groupId
            ? { user: { groupId: actor.groupId } } : { userId: actor.id },
        }),
      },
      select: {
        id: true,
        title: true,
        mode: true,
        status: true,
        responseUrl: true,
        googleAccount: { select: { userId: true, user: { select: { groupId: true } } } },
        fieldMapping: true,

        lastSyncAt: true,
        lastError: true,
        mappings: {
          select: {
            id: true,
            optionValue: true,
            jobGroupId: true,
            jobGroup: {
              select: { job: { select: { code: true, title: true } } },
            },
          },
        },
      },
    });
    requireThat(form, "Form not found", "missing");
    const { googleAccount, ...record } = form;
    return { ...record, ownerGroupId: googleAccount.user.groupId,
      canManage: actor.role === "ADMIN" || googleAccount.userId === actor.id };
  }

  async formQuestions(actor: User, formId: string) {
    parse(id, formId);
    const form = await this.repository.googleForm.findFirst({
      where: { id: formId, ...(actor.role === "ADMIN" ? {} : { googleAccount: { userId: actor.id } }) },
      select: { externalId: true, googleAccount: true },
    });
    requireThat(form, "Form not found", "missing");
    const account = form.googleAccount;
    const forms = google.forms({
      version: "v1",
      auth: await this.g.auth(account),
    });
    const { data } = await forms.forms.get({ formId: form.externalId });
    return (data.items ?? []).flatMap((item) => {
      const question = item.questionItem?.question;
      if (!question?.questionId || !item.title) return [];
      const choice = question.choiceQuestion;
      return [
        {
          id: question.questionId,
          title: item.title,
          type: question.fileUploadQuestion
            ? "file"
            : question.textQuestion
              ? "text"
              : "choice",
          customSupported: Boolean(question.textQuestion || choice),
          options:
            choice && ["RADIO", "DROP_DOWN"].includes(choice.type ?? "")
              ? (choice.options ?? []).flatMap((option) =>
                  option.value ? [option.value] : [],
                )
              : [],
        },
      ];
    });
  }

  async connect(
    u: User,

    b: any,
  ) {
    const v = parse(formSchema, b);
    const a = await this.g.own(u);
    const api = google.forms({ version: "v1", auth: await this.g.auth(a) });
    const f = (await api.forms.get({ formId: v.externalId })).data;
    await this.validateMapping(u, v, f);
    const data = {
      googleAccountId: a.id,
      title: f.info?.title || "Google Form",
      responseUrl: v.responseUrl || f.responderUri,
      mode: v.mode,
      fieldMapping: v.fieldMapping,
      status: "CONNECTED" as const,
      mappings: { create: v.jobMappings },
    };
    return this.repository.transaction(async (tx) => {
      for (const mapping of v.jobMappings) await assigned(tx, u, mapping.jobGroupId);
      const existing = await tx.googleForm.findUnique({
        where: { externalId: v.externalId },
        select: { id: true, status: true, googleAccountId: true, _count: { select: { mappings: true } } },
      });
      if (existing) {
        // Reuse the form ID so responses already imported are still deduplicated.
        requireThat(existing.status === "DISCONNECTED" && (existing.googleAccountId === a.id || existing._count.mappings === 0),
          "Biểu mẫu đang được quản lý bởi một kết nối khác.", "conflict");
        return tx.googleForm.update({
          where: {
            id: existing.id, status: "DISCONNECTED",
            OR: [{ googleAccountId: a.id }, { mappings: { none: {} } }],
          },
          data: { ...data, mappings: { deleteMany: {}, create: v.jobMappings } },
          include: { mappings: true },
        });
      }
      return tx.googleForm.create({
        data: { ...data, externalId: v.externalId },
        include: { mappings: true },
      });
    }, { isolationLevel: "Serializable" });
  }

  async updateForm(actor: User, formId: string, body: unknown) {
    parse(id, formId);
    const input = parse(formUpdateSchema, body);
    const form = await this.repository.googleForm.findFirst({
      where: { id: formId, ...(actor.role === "ADMIN" ? {} : { googleAccount: { userId: actor.id } }) },
      include: { googleAccount: { include: { user: true } } },
    });
    requireThat(form, "Form not found", "missing");
    const auth = await this.g.auth(form.googleAccount);
    const api = google.forms({ version: "v1", auth });
    const definition = (await api.forms.get({ formId: form.externalId })).data;
    await this.validateMapping(
      form.googleAccount.user,
      { ...input, externalId: form.externalId, mode: form.mode },
      definition,
    );
    return this.repository.transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM "GoogleForm" WHERE id=${formId}::uuid FOR UPDATE`;
        for (const mapping of input.jobMappings)
          await assigned(tx, form.googleAccount.user, mapping.jobGroupId);
        return tx.googleForm.update({
          where: { id: formId, googleAccountId: form.googleAccountId },
          data: {
            fieldMapping: input.fieldMapping,
            responseUrl: input.responseUrl,
            mappings: { deleteMany: {}, create: input.jobMappings },
          },
          select: {
            id: true,
            fieldMapping: true,
            responseUrl: true,
            mappings: true,
          },
        });
      },
      { isolationLevel: "Serializable" },
    );
  }

  syncForm(actor: User, formId: string) {
    parse(id, formId);
    return this.s.syncOwnedForm(actor, formId);
  }

  private async validateMapping(
    u: User,
    v: z.output<typeof formSchema>,
    f: forms_v1.Schema$Form,
  ) {
    requireThat(
      new Set(v.jobMappings.map((mapping) => mapping.optionValue)).size ===
        v.jobMappings.length,
      "Duplicate option mapping",
    );
    const questions = (f.items || [])
      .map((x) => x.questionItem?.question)
      .filter(Boolean);
    const { custom = [], ...standardFields } = v.fieldMapping;
    for (const q of Object.values(standardFields))
      requireThat(
        questions.some((x) => x?.questionId === q),
        "Unknown question ID",
      );
    requireThat(
      new Set(custom.map((field) => field.label.toLocaleLowerCase("vi")))
        .size === custom.length &&
        new Set([
          ...Object.values(standardFields),
          ...custom.map((field) => field.questionId),
        ]).size ===
          new Set(Object.values(standardFields)).size + custom.length,
      "Tên hoặc câu hỏi của trường tùy chỉnh bị trùng",
    );
    for (const field of custom) {
      requireThat(
        questions.some(
          (question) =>
            question?.questionId === field.questionId &&
            (question.textQuestion || question.choiceQuestion),
        ),
        "Trường tùy chỉnh cần câu hỏi văn bản hoặc lựa chọn",
      );
    }
    requireThat(
      questions.some(
        (x) => x?.questionId === v.fieldMapping.cv && x.fileUploadQuestion,
      ),
      "CV must be file upload",
    );
    if (v.mode === "SINGLE_JOB")
      requireThat(
        v.jobMappings.length === 1 &&
          v.jobMappings[0].optionValue === "__SINGLE__",
        "Single Job mapping invalid",
      );
    else {
      const q = questions.find(
        (x) => x?.questionId === v.fieldMapping.job,
      )?.choiceQuestion;
      requireThat(
        q && ["RADIO", "DROP_DOWN"].includes(q.type || ""),
        "Job must be single choice",
      );
      requireThat(
        v.jobMappings.every((m) =>
          q.options?.some((o) => o.value === m.optionValue),
        ),
        "Invalid option mapping",
      );
    }
    for (const m of v.jobMappings)
      await assigned(this.repository, u, m.jobGroupId);
  }

  async disconnect(
    u: User,

    id: string,
  ) {
    const r = await this.repository.googleForm.updateMany({
      where: { id, ...(u.role === "ADMIN" ? {} : { googleAccount: { userId: u.id } }) },
      data: { status: "DISCONNECTED" },
    });
    requireThat(r.count, "Form not found", "missing");
    return { ok: true };
  }

  async notifications(actor: User) {
    const now = new Date();
    const recent = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
    const lead = actor.role === "HR_LEAD";
    const scope = {
      ...(actor.role === "RECRUITER" ? { ownerId: actor.id } : {}),
      jobGroup: {
        groupId: actor.groupId ?? "00000000-0000-0000-0000-000000000000",
      },
    };
    const [mail, forms, interviews, proposals] = await Promise.all([
      this.repository.emailMessage.findMany({
        where: {
          googleAccount: { userId: actor.id },
          direction: "INBOUND",
          receivedAt: { gte: recent },
        },
        select: { id: true, subject: true, receivedAt: true },
        orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
        take: 40,
      }),
      this.repository.intake.findMany({
        where: {
          sourceOwnerId: actor.id,
          source: "GOOGLE_FORMS",
          status: { in: ["PENDING_REVIEW", "EXCEPTION", "RETRY"] },
        },
        select: { id: true, status: true, createdAt: true, payload: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: 30,
      }),
      this.repository.interview.findMany({
        where: {
          status: "COMPLETED",
          endAt: { gte: recent },
          application: { ...scope, ...(lead ? {} : { ownerId: actor.id }) },
        },
        select: {
          id: true,
          endAt: true,
          application: {
            select: { candidate: { select: { fullName: true } } },
          },
          _count: {
            select: {
              attendees: {
                where: {
                  type: "INTERVIEWER",
                  feedback: null,
                  tokens: {
                    none: {
                      usedAt: null,
                      revokedAt: null,
                      expiresAt: { gt: now },
                    },
                  },
                },
              },
            },
          },
        },
        orderBy: [{ endAt: "desc" }, { id: "desc" }],
        take: 25,
      }),
      lead
        ? this.repository.decisionProposal.findMany({
            where: { status: "PENDING", application: scope },
            select: {
              id: true,
              applicationId: true,
              proposedStatus: true,
              createdAt: true,
              application: {
                select: { candidate: { select: { fullName: true } } },
              },
            },
            orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            take: 30,
          })
        : [],
    ]);
    const transfers = actor.groupId ? await this.repository.operation.findMany({
      where: { type: "INTERVIEW_HANDOVER", status: "SUCCEEDED", createdAt: { gte: recent },
        payload: { path: ["recipientId"], equals: actor.id } },
      select: { id: true, createdAt: true, payload: true },
      orderBy: { createdAt: "desc" }, take: 30,
    }) : [];
    const transferIds = transfers.flatMap(({ payload }) =>
      (payload as { interviewIds: string[] }).interviewIds);
    const assignedInterviews = transferIds.length ? await this.repository.interview.findMany({
      where: { id: { in: transferIds }, coordinatorId: actor.id,
        application: { jobGroup: { groupId: actor.groupId! } } },
      select: { id: true, application: { select: { candidate: { select: { fullName: true } } } } },
    }) : [];
    const assignedById = new Map(assignedInterviews.map((item) => [item.id, item]));
    const delivered = new Set<string>();
    const handovers = transfers.flatMap((transfer) =>
      (transfer.payload as { interviewIds: string[] }).interviewIds.flatMap((interviewId) => {
        const item = assignedById.get(interviewId);
        if (!item || delivered.has(interviewId)) return [];
        delivered.add(interviewId);
        return [{
          id: `interview-handover:${transfer.id}:${interviewId}`,
          title: "Bạn được bàn giao lịch phỏng vấn",
          detail: item.application.candidate.fullName,
          at: transfer.createdAt,
          href: `/interviews?interview=${interviewId}`,
        }];
      }),
    );
    return [
      ...handovers,
      ...mail.map((item) => ({
        id: `mail:${item.id}`,
        title: "Thư Gmail mới",
        detail: item.subject || "Không tiêu đề",
        at: item.receivedAt,
        href: `/inbox?tab=mail&message=${item.id}`,
      })),
      ...forms.map((item) => ({
        id: `form:${item.id}`,
        title:
          item.status === "PENDING_REVIEW"
            ? "Hồ sơ Forms chờ duyệt"
            : "Hồ sơ Forms cần xử lý",
        detail:
          (item.payload as { person?: { fullName?: string } } | null)?.person
            ?.fullName ?? "Google Forms",
        at: item.createdAt,
        href: "/inbox",
      })),
      ...interviews.flatMap((item) => {
        const detail = item.application.candidate.fullName;
        const href = `/interviews?interview=${item.id}`;
        const reminder = item._count.attendees;
        return [
          {
            id: `interview:${item.id}`,
            title: "Đã hoàn tất phỏng vấn",
            detail,
            at: item.endAt,
            href,
          },
          ...(reminder
            ? [
                {
                  id: `feedback:${item.id}:${reminder}`,
                  title: "Cần gửi yêu cầu đánh giá",
                  detail: `${detail} · ${reminder} người phỏng vấn`,
                  at: item.endAt,
                  href,
                },
              ]
            : []),
        ];
      }),
      ...proposals.map((item) => ({
        id: `proposal:${item.id}`,
        title:
          item.proposedStatus === "REJECTED"
            ? "Đề xuất từ chối chờ duyệt"
            : "Đề xuất gửi offer chờ duyệt",
        detail: item.application.candidate.fullName,
        at: item.createdAt,
        href: `/applications/${item.applicationId}`,
      })),
    ].sort(
      (a, b) => b.at.getTime() - a.at.getTime() || a.id.localeCompare(b.id),
    );
  }

  async inbox(
    u: User,

    q: any,
  ) {
    const p = page(q);
    const inboundOnly = q.inboundOnly === "true";
    const where: Prisma.EmailMessageWhereInput = {
      googleAccount: { userId: u.id },
      ...(inboundOnly ? { direction: "INBOUND" } : {}),
    };
    const messages = this.repository.emailMessage.findMany({
      where,
      ...(inboundOnly ? { select: { id: true } } : {}),
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
    });
    if (q.includeTotal !== "true") return messages;
    const [data, total] = await Promise.all([
      messages,
      this.repository.emailMessage.count({ where }),
    ]);
    return { data, meta: { ...p, total } };
  }

  async messageDetail(actor: User, messageId: string) {
    parse(id, messageId);
    const message = await this.repository.emailMessage.findFirst({
      where: { id: messageId, googleAccount: { userId: actor.id } },
      select: {
        id: true,
        threadId: true,
        googleAccountId: true,
        googleAccount: { select: { status: true } },
      },
    });
    requireThat(message, "Message not found", "missing");
    const thread = await this.repository.emailMessage.findMany({
      where: {
        threadId: message.threadId,
        googleAccountId: message.googleAccountId,
        googleAccount: { userId: actor.id },
      },
      select: {
        id: true,
        sender: true,
        recipients: true,
        subject: true,
        body: true,
        direction: true,
        classification: true,
        receivedAt: true,
        attachmentMetadata: true,
        applicationId: true,
      },
      orderBy: [{ receivedAt: "desc" }, { id: "desc" }],
      take: 100,
    });
    return {
      messageId,
      thread: thread.reverse(),
      attachmentAccess: message.googleAccount.status === "CONNECTED",
    };
  }

  async attachment(
    actor: User,
    messageId: string,
    index: string,
    preview: boolean,
    res: Response,
  ) {
    parse(id, messageId);
    const slot = parse(
      z
        .string()
        .regex(/^\d{1,2}$/)
        .transform(Number),
      index,
    );
    const message = await this.repository.emailMessage.findFirst({
      where: { id: messageId, googleAccount: { userId: actor.id } },
      include: { googleAccount: true },
    });
    requireThat(message, "Message not found", "missing");
    const gmail = google.gmail({
      version: "v1",
      auth: await this.g.auth(message.googleAccount),
    });
    const { data } = await gmail.users.messages.get({
      userId: "me",
      id: message.externalId,
      format: "full",
    });
    const item = parts(data.payload).filter(
      (part) => part.filename && /\.(pdf|docx)$/i.test(part.filename),
    )[slot];
    requireThat(
      item?.body?.size > 0 && item.body.size <= cvLimit,
      "CV missing or too large",
    );
    const encoded = item.body.attachmentId
      ? (
          await gmail.users.messages.attachments.get({
            userId: "me",
            messageId: message.externalId,
            id: item.body.attachmentId,
          })
        ).data.data
      : item.body.data;
    requireThat(
      typeof encoded === "string" &&
        encoded.length <= Math.ceil(cvLimit / 3) * 4 + 4,
      "CV missing or too large",
    );
    const bytes = Buffer.from(encoded, "base64url");
    const mimeType = cvContentType(item.filename, bytes);
    requireThat(
      mimeType && (!preview || mimeType === PDF_MIME),
      "Invalid CV or unsupported preview",
    );
    return sendPrivateCv(res, bytes, mimeType, item.filename, preview);
  }

  async formCv(actor: User, intakeId: string, preview: boolean, res: Response) {
    parse(id, intakeId);
    const receipt = await this.repository.intake.findFirst({
      where: {
        id: intakeId,
        source: "GOOGLE_FORMS",
        sourceOwnerId: actor.id,
        sourceGroupId: actor.groupId ?? "00000000-0000-0000-0000-000000000000",
        status: { in: ["PENDING_REVIEW", "EXCEPTION", "RETRY"] },
      },
      select: { payload: true },
    });
    const fileId = (receipt?.payload as { cv?: { fileId?: string } } | null)?.cv
      ?.fileId;
    requireThat(fileId, "CV not found", "missing");
    const auth = await this.g.auth(await this.g.own(actor));
    const { name, buf } = await this.s.readFormCv(auth, fileId);
    const mime = cvContentType(name, buf);
    requireThat(
      mime && (!preview || mime === PDF_MIME),
      "Invalid CV or unsupported preview",
    );
    return sendPrivateCv(res, buf, mime, name, preview);
  }

  /** Figures for the inbox header: the caller's own intake queue and own mailbox only. */
  async intakeSummary(u: User, now = new Date()) {
    const offset = 7 * 60 * 60 * 1000;
    const local = new Date(now.valueOf() + offset);
    const today = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) - offset);
    const [pending, importedToday, inboundToday] = await Promise.all([
      this.repository.intake.count({
        where: { sourceOwnerId: u.id, status: { in: ["PENDING_REVIEW", "EXCEPTION", "RETRY"] } },
      }),
      this.repository.intake.count({
        where: { sourceOwnerId: u.id, status: "IMPORTED", updatedAt: { gte: today } },
      }),
      this.repository.emailMessage.count({
        where: { googleAccount: { userId: u.id }, direction: "INBOUND", receivedAt: { gte: today } },
      }),
    ]);
    return { pending, importedToday, inboundToday };
  }

  async intakes(
    u: User,

    q: any,
  ) {
    const p = page(q);
    if (q.formReviewsOnly === "true") {
      if (u.role === "ADMIN" || !u.groupId) return [];
      return this.repository.intake.findMany({
        where: {
          source: "GOOGLE_FORMS",
          status: "PENDING_REVIEW",
          sourceGroupId: u.groupId,
          sourceOwnerId: u.id,
        },
        select: { id: true },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        take: p.limit,
      });
    }
    const where: Prisma.IntakeWhereInput = {
      sourceOwnerId: u.id,
      ...(q.pendingOnly === "true"
        ? { status: { in: ["PENDING_REVIEW", "EXCEPTION", "RETRY"] } }
        : {}),
    };
    const rows = await this.repository.intake.findMany({
      where,
      skip: (p.page - 1) * p.limit,
      take: p.limit,
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
      select: {
        id: true,
        source: true,
        status: true,
        errorCode: true,
        payload: true,
        selectedJobGroupId: true,
        externalRef: true,
        createdAt: true,
      },
    });
    const jobs = await this.repository.jobGroup.findMany({
      where: {
        active: true,
        groupId: u.groupId || "00000000-0000-0000-0000-000000000000",
        job: { status: "OPEN" },
      },
      include: { job: true },
    });
    const messages = await this.repository.emailMessage.findMany({
      where: {
        googleAccount: { userId: u.id },
        externalId: {
          in: rows
            .filter((row) => row.source === "GMAIL")
            .map((row) => row.externalRef),
        },
      },
      select: {
        id: true,
        externalId: true,
        attachmentMetadata: true,
        googleAccount: { select: { status: true } },
      },
    });
    const byExternalId = new Map(
      messages.map((message) => [message.externalId, message]),
    );
    const data = rows.map(({ externalRef, ...r }) => {
      const subject = String((r.payload as any)?.subject || "").toLowerCase();
      const code = jobs.filter((g) =>
        subject.includes(g.job.code.toLowerCase()),
      );
      const titles = jobs.filter((g) => matchesJobTitle(subject, g.job.title));
      return {
        ...r,
        emailMessage:
          r.source === "GMAIL" && byExternalId.has(externalRef)
            ? {
                id: byExternalId.get(externalRef)!.id,
                attachments: byExternalId.get(externalRef)!.attachmentMetadata,
                attachmentAccess:
                  byExternalId.get(externalRef)!.googleAccount.status ===
                  "CONNECTED",
              }
            : undefined,
        suggestedJobs: (titles.length ? titles : code).map((g) => ({
          jobGroupId: g.id,
          code: g.job.code,
          title: g.job.title,
        })),
      };
    });
    if (q.includeTotal !== "true") return data;
    const total = await this.repository.intake.count({ where });
    return { data, meta: { ...p, total } };
  }

  async approve(
    u: User,

    rid: string,

    b: any,
  ) {
    const v = parse(
      z.object({
        jobGroupId: id,
        attachmentIndex: z.number().int().min(0).max(99).optional(),
      }),
      b,
    );
    const r = await this.repository.intake.findFirst({
      where: {
        id: rid,
        sourceOwnerId: u.id,
        status: { in: ["PENDING_REVIEW", "EXCEPTION", "RETRY"] },
      },
    });
    requireThat(r, "Receipt not available", "missing");
    await assigned(this.repository, u, v.jobGroupId);
    return this.processReceipt(r, v.jobGroupId, v.attachmentIndex);
  }

  async retryIntake(actor: User, intakeId: string) {
    parse(id, intakeId);
    const receipt = await this.repository.intake.findFirst({
      where: {
        id: intakeId,
        sourceOwnerId: actor.id,
        sourceGroupId: actor.groupId ?? undefined,
        status: { in: ["RETRY", "EXCEPTION"] },
      },
    });
    requireThat(receipt, "Receipt not available", "missing");
    requireThat(
      receipt.selectedJobGroupId,
      "Choose a Job allocated to your group before retrying",
      "conflict",
    );
    await assigned(this.repository, actor, receipt.selectedJobGroupId);
    return this.processReceipt(receipt, receipt.selectedJobGroupId);
  }

  private async processReceipt(
    receipt: Intake,
    jobGroupId: string,
    attachmentIndex?: number,
  ) {
    const payload =
      receipt.payload &&
      typeof receipt.payload === "object" &&
      !Array.isArray(receipt.payload)
        ? (receipt.payload as Prisma.InputJsonObject)
        : {};
    const claimed = await this.repository.intake.updateMany({
      where: { id: receipt.id, status: receipt.status },
      data: {
        status: "PROCESSING",
        selectedJobGroupId: jobGroupId,
        errorCode: null,
        ...(attachmentIndex === undefined
          ? {}
          : { payload: { ...payload, attachmentIndex } }),
      },
    });
    requireThat(
      claimed.count,
      "Receipt changed; refresh before retrying",
      "conflict",
    );
    try {
      return await this.s.process(receipt, jobGroupId, attachmentIndex);
    } catch (error) {
      await this.repository.intake.updateMany({
        where: { id: receipt.id, status: "PROCESSING" },
        data: { status: "RETRY", errorCode: "IMPORT_FAILED" },
      });
      throw error;
    }
  }

  async ignore(
    u: User,

    rid: string,
  ) {
    const x = await this.repository.intake.updateMany({
      where: {
        id: rid,
        sourceOwnerId: u.id,
        status: { in: ["PENDING_REVIEW", "EXCEPTION", "RETRY"] },
      },
      data: { status: "IGNORED" },
    });
    requireThat(x.count, "Receipt not available", "missing");
    return { ok: true };
  }

  async download(
    u: User,

    did: string,

    res: Response,
    preview = false,
  ) {
    parse(id, did);
    const d = await this.repository.document.findUnique({
      where: { id: did },
    });
    requireThat(d, "Document not found", "missing");
    await appAccess(this.repository, u, d.applicationId);
    const pdf = d.mimeType === PDF_MIME;
    requireThat(!preview || pdf, "Preview is available for PDF only");
    const fixture = /^demo-metadata-only\/(\d{1,2})\/([12])$/.exec(
      d.storageKey,
    );
    let bytes: Buffer;
    if (fixture) {
      requireThat(
        demoDocumentEnabled() || localSampleDocumentsEnabled(),
        "Fixture is unavailable",
        "missing",
      );
      bytes = demoDocument(Number(fixture[1]), Number(fixture[2]));
    } else {
      const options = cloudOptions(await this.config?.snapshot());
      const url = cloud.utils.private_download_url(d.storageKey, "", {
        ...options,
        resource_type: "raw",
        type: "authenticated",
        expires_at: Math.floor(Date.now() / 1000) + 60,
        attachment: true,
      });
      try {
        const response = await fetch(url, {
          redirect: "error",
          signal: AbortSignal.timeout(15000),
        });
        if (!response.ok || !response.body) throw new Error("Storage error");
        const reader = response.body.getReader();
        const chunks: Uint8Array[] = [];
        let length = 0;
        try {
          for (;;) {
            const part = await reader.read();
            if (part.done) break;
            length += part.value.byteLength;
            if (length > cvLimit) throw new Error("Oversized document");
            chunks.push(part.value);
          }
        } finally {
          await reader.cancel().catch(() => undefined);
        }
        bytes = Buffer.concat(chunks, length);
      } catch {
        throw new BadGatewayException(
          "Private document storage is unavailable",
        );
      }
    }
    if (
      bytes.length !== d.size ||
      createHash("sha256").update(bytes).digest("hex") !== d.sha256 ||
      cvContentType(d.fileName, bytes) !== d.mimeType
    ) {
      throw new BadGatewayException("Document integrity check failed");
    }
    return sendPrivateCv(res, bytes, d.mimeType, d.fileName, preview);
  }
}

@Injectable()
export class TemplatesService {
  constructor(private readonly repository: CommunicationRepository) {}

  list(u: User) {
    return this.repository.template.findMany({
      where: {
        OR: [
          { scope: "PERSONAL", creatorId: u.id },
          ...(u.groupId
            ? [{ scope: "GROUP" as const, groupId: u.groupId }]
            : []),
        ],
      },
    });
  }

  create(
    u: User,

    b: any,
  ) {
    const v = parse(
      z.object({
        scope: z.enum(["GROUP", "PERSONAL"]),
        name: text.max(100),
        subject: text.max(300),
        body: text,
      }),
      b,
    );
    requireThat(
      v.scope === "PERSONAL" || (u.role === "HR_LEAD" && u.groupId),
      "Group template forbidden",
      "forbidden",
    );
    return this.repository.template.create({
      data: {
        ...v,
        creatorId: u.id,
        groupId: v.scope === "GROUP" ? u.groupId : null,
      },
    });
  }

  async update(
    u: User,

    tid: string,

    b: any,
  ) {
    const v = parse(
      z.object({
        name: text.max(100).optional(),
        subject: text.max(300).optional(),
        body: text.optional(),
      }),
      b,
    );
    const t = await this.repository.template.findFirst({
      where: {
        id: tid,
        OR: [
          { creatorId: u.id, scope: "PERSONAL" },
          ...(u.role === "HR_LEAD" && u.groupId
            ? [{ scope: "GROUP" as const, groupId: u.groupId }]
            : []),
        ],
      },
    });
    requireThat(t, "Template not found", "missing");
    return this.repository.template.update({ where: { id: tid }, data: v });
  }

  async remove(
    u: User,

    tid: string,
  ) {
    const r = await this.repository.template.deleteMany({
      where: {
        id: tid,
        OR: [
          { scope: "PERSONAL", creatorId: u.id },
          ...(u.role === "HR_LEAD" && u.groupId
            ? [{ scope: "GROUP" as const, groupId: u.groupId }]
            : []),
        ],
      },
    });
    requireThat(r.count, "Template not found", "missing");
    return { ok: true };
  }
}

@Injectable()
export class MailService {
  constructor(
    private readonly repository: CommunicationRepository,
    private g: GoogleService,
    private readonly config?: SystemConfigService,
  ) {}

  async operationStatus(actor: User, operationId: string) {
    parse(id, operationId);
    const operation = await this.repository.operation.findFirst({
      where: {
        id: operationId,
        payload: { path: ["actorId"], equals: actor.id },
      },
      select: { id: true, type: true, status: true, createdAt: true },
    });
    requireThat(operation, "Operation not found", "missing");
    return operation;
  }

  async preview(
    u: User,

    tid: string,

    b: any,
  ) {
    const v = parse(
      z.object({ applicationId: id, interviewId: id.optional() }),
      b,
    );
    const a = await appAccess(this.repository, u, v.applicationId);
    const t = await this.repository.template.findFirst({
      where: {
        id: tid,
        OR: [
          { scope: "PERSONAL", creatorId: u.id },
          ...(u.groupId
            ? [{ scope: "GROUP" as const, groupId: u.groupId }]
            : []),
        ],
      },
    });
    requireThat(t, "Template not found", "missing");
    const i = v.interviewId
      ? await this.repository.interview.findFirst({
          where: { id: v.interviewId, applicationId: a.id },
        })
      : null;
    const companyName = hiringCompanyName(await this.config?.snapshot());
    const vars: Record<string, string | undefined> = {
      candidateName: a.candidate.fullName,
      jobTitle: a.job.title,
      recruiterName: u.fullName,
      companyName,
      interviewTime: i
        ? new Intl.DateTimeFormat("vi-VN", {
            dateStyle: "full",
            timeStyle: "short",
            timeZone: "Asia/Ho_Chi_Minh",
          }).format(i.startAt) + " (giờ Việt Nam)"
        : undefined,
      meetingLink: i?.meetLink ?? undefined,
      interviewLocation: i?.meetLink || i?.location || undefined,
    };
    const render = (s: string) =>
      s.replace(/\{\{(\w+)\}\}/g, (_, k) => {
        requireThat(vars[k] !== undefined, "Missing template variable: " + k);
        return vars[k]!;
      });
    const includesLocation = /\{\{(?:interviewLocation|meetingLink)\}\}/.test(
      t.subject + t.body,
    );
    const schedule =
      includesLocation && i?.status === "SCHEDULED"
        ? candidateInterviewSchedule(i, a.job.title)
        : undefined;
    return {
      subject: render(t.subject),
      body: render(t.body),
      companyName,
      schedule,
    };
  }

  async send(
    u: User,

    aid: string,

    b: any,
  ) {
    const v = parse(
      z.object({
        subject: text.max(300).refine((x) => !/[\r\n]/.test(x)),
        body: text,
        replyToMessageId: id.optional(),
        interviewId: id.optional(),
        idempotencyKey: z.string().uuid(),
      }),
      b,
    );
    const a = await appAccess(this.repository, u, aid);
    if (u.role !== "HR_LEAD" && a.ownerId !== u.id) {
      const activeTalent =
        !v.replyToMessageId &&
        !v.interviewId &&
        a.status === "REJECTED" &&
        (await this.repository.application.count({
          where: {
            id: aid,
            status: "REJECTED",
            jobGroup: { groupId: u.groupId! },
            talent: { is: { revokedAt: null, expiresAt: { gt: new Date() } } },
          },
        }));
      requireThat(
        activeTalent,
        "Chỉ người phụ trách hoặc trưởng nhóm được gửi email cho hồ sơ này.",
        "forbidden",
      );
    }
    const interview = v.interviewId
      ? await this.repository.interview.findFirst({
          where: { id: v.interviewId, applicationId: aid, status: "SCHEDULED" },
        })
      : null;
    requireThat(
      !v.interviewId || interview,
      "Lịch phỏng vấn đã thay đổi. Hãy chọn và điền lại mẫu.",
    );
    const ga = await this.g.own(u);
    const auth = await this.g.auth(ga);
    const parent = v.replyToMessageId
      ? await this.repository.emailMessage.findFirst({
          where: {
            id: v.replyToMessageId,
            applicationId: aid,
            googleAccountId: ga.id,
          },
        })
      : null;
    requireThat(!v.replyToMessageId || parent, "Invalid reply message");
    const operationKey = `send:${u.id}:${v.idempotencyKey}`;
    const existing = await this.repository.operation.findUnique({
      where: { key: operationKey },
    });
    if (existing) return { operationId: existing.id, status: existing.status };
    const operation = await this.repository.operation.create({
      data: {
        key: operationKey,
        type: "GMAIL_SEND",
        payload: { actorId: u.id, applicationId: aid },
        status: "RUNNING",
      },
    });
    const gmail = google.gmail({ version: "v1", auth });
    const subject = parent
      ? "Re: " + parent.subject.replace(/^Re:\s*/i, "")
      : v.subject;
    try {
      const raw = await brandedCandidateMail(
        {
          to: a.candidate.normalizedEmail,
          from: ga.email,
          subject,
          body: v.body,
          schedule: interview
            ? candidateInterviewSchedule(interview, a.job.title)
            : undefined,
          inReplyTo: parent?.rfcMessageId ?? undefined,
          references: parent?.referencesHeader ?? undefined,
        },
        await this.config?.snapshot(),
      );
      const sent = await gmail.users.messages.send({
        userId: "me",
        requestBody: { raw, threadId: parent?.threadId },
      });
      requireThat(sent.data.id, "Google send returned no ID");
      await this.repository.transaction([
        this.repository.emailMessage.create({
          data: {
            googleAccountId: ga.id,
            externalId: sent.data.id,
            threadId: sent.data.threadId || sent.data.id,
            sender: ga.email,
            recipients: [a.candidate.normalizedEmail],
            subject,
            body: v.body,
            direction: "OUTBOUND",
            classification: "HR_OUTBOUND",
            receivedAt: new Date(),
            applicationId: aid,
          },
        }),
        this.repository.operation.update({
          where: { id: operation.id },
          data: { status: "SUCCEEDED" },
        }),
      ]);
      return { operationId: operation.id, status: "SUCCEEDED" };
    } catch {
      await this.repository.operation.update({
        where: { id: operation.id },
        data: {
          status: "UNKNOWN",
          lastError: "MANUAL_RECONCILIATION_REQUIRED",
        },
      });
      return { operationId: operation.id, status: "UNKNOWN" };
    }
  }
}
