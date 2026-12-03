import "dotenv/config";
import { createHash } from "node:crypto";
import { PrismaClient, type AppStatus, type JobStatus } from "@prisma/client";
import bcrypt from "bcryptjs";
import { demoDocumentMetadata } from "../src/common/demo-document";
import { candidateTemplates } from "./candidate-templates";
import { addVietnamCalendarMonths } from "../src/common/retention";

export const demoUsers = [
  ["admin", "Nguyễn Minh Anh"],
  ["lead1", "Trần Thu Hà"],
  ["lead2", "Lê Hoàng Nam"],
  ["recruiter1", "Nguyễn Thị Linh"],
  ["recruiter2", "Phạm Thu Hương"],
  ["recruiter3", "Trần Ngọc Mai"],
  ["recruiter4", "Lê Minh Tuấn"],
  ["recruiter5", "Võ Thanh Trúc"],
  ["recruiter6", "Nguyễn Hoàng Anh"],
  ["recruiter7", "Phan Thị Thảo"],
  ["recruiter8", "Đặng Minh Quân"],
  ["recruiter9", "Trương Ngọc Hân"],
  ["recruiter10", "Bùi Đức Long"],
] as const;

export function demoId(key: string) {
  const hex = createHash("sha256")
    .update(`hireflow-demo-v1:${key}`)
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-4${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

export function demoDatabase() {
  if (
    !["development", "test"].includes(process.env.NODE_ENV ?? "") ||
    process.env.HIREFLOW_DEMO_SEED !== "1"
  ) {
    throw new Error(
      "Demo seed requires NODE_ENV=development or test and HIREFLOW_DEMO_SEED=1",
    );
  }
  const url = new URL(process.env.DATABASE_URL ?? "");
  const localSample = process.env.HIREFLOW_LOCAL_SAMPLE_SEED === "1" &&
    process.env.NODE_ENV === "development" && url.pathname === "/hireflow";
  if (
    !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
    (!localSample && !["/hireflow_demo", "/hireflow_test"].includes(url.pathname))
  ) {
    throw new Error(
      "Demo fixtures require a local demo/test database or the explicit local sample seed command",
    );
  }
  return new PrismaClient();
}

const jobs = [
  [
    "Backend Developer",
    "Engineering",
    ["NestJS", "PostgreSQL", "REST"],
    10,
    [6, 4],
    "OPEN",
  ],
  [
    "Frontend Developer",
    "Engineering",
    ["React", "TypeScript", "Tailwind"],
    6,
    [5, 0],
    "OPEN",
  ],
  [
    "Full-stack Developer",
    "Engineering",
    ["React", "Node.js", "Prisma"],
    6,
    [4, 2],
    "OPEN",
  ],
  [
    "Java Developer",
    "Engineering",
    ["Java", "Spring Boot", "SQL"],
    4,
    [3, 0],
    "ON_HOLD",
  ],
  ["SAP ABAP Developer", "ERP", ["ABAP", "SAP", "OData"], 3, [2, 0], "CLOSED"],
  [
    "Odoo Developer",
    "ERP",
    ["Python", "Odoo", "PostgreSQL"],
    3,
    [2, 0],
    "OPEN",
  ],
  [
    "Business Analyst",
    "Operations",
    ["BPMN", "SQL", "Requirements"],
    4,
    [0, 4],
    "OPEN",
  ],
  [
    "QA Engineer",
    "Quality",
    ["Playwright", "API Testing", "SQL"],
    4,
    [2, 2],
    "OPEN",
  ],
  [
    "DevOps Engineer",
    "Infrastructure",
    ["Docker", "CI/CD", "Linux"],
    3,
    [1, 0],
    "DRAFT",
  ],
  [
    "UI/UX Designer",
    "Design",
    ["Figma", "Research", "Accessibility"],
    3,
    [0, 3],
    "OPEN",
  ],
  [
    "IT Business Consultant",
    "Consulting",
    ["ERP", "Consulting", "Reporting"],
    2,
    [0, 2],
    "ARCHIVED",
  ],
  [
    "Software Engineer Intern",
    "Engineering",
    ["Git", "JavaScript", "SQL"],
    5,
    [3, 1],
    "OPEN",
  ],
] as const;
const familyNames = [
  "Nguyễn",
  "Trần",
  "Lê",
  "Phạm",
  "Võ",
  "Đặng",
  "Bùi",
  "Đỗ",
  "Phan",
  "Vũ",
];
const givenNames = [
  "Minh Quang",
  "Thảo Vy",
  "Gia Hân",
  "Đức Anh",
  "Khánh Linh",
  "Hoàng Phúc",
  "Thanh Tâm",
  "Bảo Ngọc",
  "Hải Yến",
  "Tuấn Kiệt",
];
const groupId = (i: number) => demoId(`group:${i}`);
const jobId = (i: number) => demoId(`job:${i}`);
const allocationId = (job: number, group: number) =>
  demoId(`allocation:${job}:${group}`);
const userId = (name: string) => demoId(`user:${name}`);
const mailbox = (i: number) => demoId(`google:${i}`);
const recruiter = (group: number, index: number) => group * 5 + (index % 5) + 1;
const recruiterId = (i: number) => userId(`recruiter${i}`);
const email = (i: number) => `candidate${i + 1}@hireflow.test`;

export async function seedDemo(
  db: PrismaClient,
  reference: string,
  passwordHash: string,
) {
  const base = new Date(`${reference}T02:00:00.000Z`);
  if (
    !/^\d{4}-\d\d-\d\d$/.test(reference) ||
    Number.isNaN(base.valueOf()) ||
    base.toISOString().slice(0, 10) !== reference
  ) {
    throw new Error("DEMO_REFERENCE_DATE must be a real YYYY-MM-DD date");
  }
  const day = (offset: number) =>
    new Date(base.valueOf() + offset * 86_400_000);
  const allocations = jobs.flatMap((job, index) =>
    job[4].flatMap((quota, group) =>
      quota
        ? [
            {
              id: allocationId(index, group),
              jobId: jobId(index),
              groupId: groupId(group),
              quota,
              job: index,
              group,
            },
          ]
        : [],
    ),
  );
  const usable = allocations.filter((a) => jobs[a.job][5] === "OPEN");
  const firstAllocation = (candidate: number) =>
    candidate < 4
      ? usable.find((a) => a.job === 0 && a.group === 1)!
      : usable[candidate % usable.length];
  const apps = Array.from({ length: 150 }, (_, i) => {
    const c = i % 100;
    const allocation =
      i >= 100
        ? usable.find(
            (a) => a.group === c % 2 && a.job !== firstAllocation(c).job,
          )!
        : firstAllocation(c);
    const fallback = (
      [
        "SCREENING",
        "INTERVIEW",
        "EVALUATION",
        "OFFER",
        "REJECTED",
        "WITHDRAWN",
      ] as const
    )[i % 6];
    const status: AppStatus = i < 4 ? "HIRED" : i < 24 ? "REJECTED" : fallback;
    const owner = recruiter(allocation.group, Math.floor(i / 2));
    return {
      index: i,
      candidate: c,
      group: allocation.group,
      owner,
      status,
      record: {
        id: demoId(`application:${i}`),
        candidateId: demoId(`candidate:${c}`),
        jobId: allocation.jobId,
        jobGroupId: allocation.id,
        ownerId: recruiterId(owner),
        status,
        skills: [...jobs[allocation.job][2]],
        level: i % 3 ? "Mid-level" : "Junior",
        createdAt: day(-90 + (i % 20)),
      },
    };
  });
  const source = (i: number) =>
    i % 2 ? ("GOOGLE_FORMS" as const) : ("GMAIL" as const);
  await db.$transaction(
    async (tx) => {
      await tx.group.createMany({
        data: [
          { id: groupId(0), name: "Group A – Technology Recruitment" },
          { id: groupId(1), name: "Group B – Business Recruitment" },
        ],
        skipDuplicates: true,
      });
      await tx.user.createMany({
        data: demoUsers.map(([key, fullName], i) => ({
          id: userId(key),
          email: `${key}@hireflow.test`,
          fullName,
          passwordHash,
          status: "ACTIVE",
          role: i === 0 ? "ADMIN" : i < 3 ? "HR_LEAD" : "RECRUITER",
          groupId:
            i === 0 ? null : groupId(i === 1 || (i >= 3 && i <= 7) ? 0 : 1),
        })),
        skipDuplicates: true,
      });
      await tx.googleAccount.createMany({
        data: Array.from({ length: 10 }, (_, n) => ({
          id: mailbox(n + 1),
          userId: recruiterId(n + 1),
          googleSubject: `demo-fixture-${n + 1}`,
          email: `recruiter${n + 1}@hireflow.test`,
          status: "DISCONNECTED",
          scopes: [],
        })),
        skipDuplicates: true,
      });
      await tx.job.createMany({
        data: jobs.map(
          ([title, department, skills, headcount, quota, status], i) => ({
            id: jobId(i),
            code: `HF-DEMO-${String(i + 1).padStart(3, "0")}`,
            title,
            department,
            skills: [...skills],
            headcount,
            status: status as JobStatus,
            ownerId: userId(quota[0] ? "lead1" : "lead2"),
            description: `Tham gia đội ${department} tại TP. Hồ Chí Minh. Phụ trách triển khai, kiểm thử và cải tiến hệ thống. Yêu cầu: ${skills.join(", ")}.`,
            level: i === 11 ? "Intern" : i % 3 ? "Mid-level" : "Senior",
            deadline: day(
              i === 0 || status === "CLOSED" || status === "ARCHIVED"
                ? -3
                : 14 + i,
            ),
          }),
        ),
        skipDuplicates: true,
      });
      await tx.jobGroup.createMany({
        data: allocations.map(({ job, group, ...record }) => record),
        skipDuplicates: true,
      });
      await tx.jobAssignment.createMany({
        data: allocations.flatMap((a) =>
          Array.from({ length: 5 }, (_, index) => ({
            id: demoId(`assignment:${a.id}:${index}`),
            jobGroupId: a.id,
            userId: recruiterId(recruiter(a.group, index)),
            active: !["ARCHIVED", "CLOSED"].includes(jobs[a.job][5]),
          })),
        ),
        skipDuplicates: true,
      });
      await tx.candidate.createMany({
        data: Array.from({ length: 100 }, (_, i) => ({
          id: demoId(`candidate:${i}`),
          normalizedEmail: email(i),
          fullName: `${familyNames[i % 10]} ${givenNames[Math.floor(i / 10)]}`,
          phone: `000000${String(i).padStart(4, "0")}`,
        })),
        skipDuplicates: true,
      });
      await tx.application.createMany({
        data: apps.map((a) => a.record),
        skipDuplicates: true,
      });
      const pathTo = (status: AppStatus): AppStatus[] => {
        const pipeline: AppStatus[] = [
          "SCREENING",
          "INTERVIEW",
          "EVALUATION",
          "OFFER",
          "HIRED",
        ];
        return status === "REJECTED" || status === "WITHDRAWN"
          ? ["SCREENING", status]
          : pipeline.slice(0, pipeline.indexOf(status) + 1);
      };
      await tx.statusHistory.createMany({
        data: apps.flatMap((a) => {
          const path = pathTo(a.status);
          return path.map((to, i) => ({
            id: demoId(`history:${a.index}:${i}`),
            applicationId: a.record.id,
            actorId: ["OFFER", "HIRED", "REJECTED"].includes(to)
              ? userId(`lead${a.group + 1}`)
              : a.record.ownerId,
            from: path[i - 1],
            to,
            reason:
              to === "HIRED"
                ? "Demo: ứng viên đã chấp nhận đề nghị"
                : "Demo: cập nhật hồ sơ",
            createdAt: day(-19 + i),
          }));
        }),
        skipDuplicates: true,
      });
      await tx.decisionProposal.createMany({
        data: apps.flatMap((a) => {
          const proposedStatus = a.status === "HIRED" ? "OFFER" : a.status;
          return proposedStatus === "OFFER" || proposedStatus === "REJECTED"
            ? [
                {
                  id: demoId(`proposal:${a.index}`),
                  applicationId: a.record.id,
                  proposerId: a.record.ownerId,
                  reviewerId: userId(`lead${a.group + 1}`),
                  proposedStatus,
                  status: "APPROVED" as const,
                  reason: "Demo: HR Lead đã duyệt đề xuất",
                  potential: a.index >= 4 && a.index < 19,
                  reviewedAt: day(-16),
                },
              ]
            : [];
        }),
        skipDuplicates: true,
      });
      await tx.talentEntry.createMany({
        data: apps.slice(4, 19).map((a, i) => {
          const createdAt = day(i < 3 ? -65 : i < 6 ? -55 : -7 - i);
          return {
            id: demoId(`pool:${i}`),
            applicationId: a.record.id,
            consentEvidence: `Demo fixture consent, ${createdAt.toISOString().slice(0, 10)}`,
            createdAt,
            expiresAt: addVietnamCalendarMonths(createdAt, 2),
          };
        }),
        skipDuplicates: true,
      });
      await tx.googleForm.createMany({
        data: Array.from({ length: 10 }, (_, i) => ({
          id: demoId(`form:${i}`),
          googleAccountId: mailbox(i + 1),
          externalId: `demo-form-${i + 1}`,
          title: `[Demo fixture] Đơn ứng tuyển số ${i + 1}`,
          status: i % 3 === 0 ? "ERROR" : "DISCONNECTED",
          mode: i % 2 ? "MULTIPLE_JOBS" : "SINGLE_JOB",
          fieldMapping: {
            fullName: "name",
            email: "email",
            cv: "cv",
            ...(i % 2 ? { job: "position" } : {}),
          },
          lastSyncAt: day(-2),
          lastError: i % 3 === 0 ? "DEMO_MAPPING_MISMATCH" : null,
        })),
        skipDuplicates: true,
      });
      await tx.formMapping.createMany({
        data: Array.from({ length: 10 }, (_, i) =>
          usable
            .filter((a) => a.group === (i < 5 ? 0 : 1))
            .slice(0, i % 2 ? 2 : 1)
            .map((a, j) => ({
              id: demoId(`mapping:${i}:${j}`),
              formId: demoId(`form:${i}`),
              jobGroupId: a.id,
              optionValue: i % 2 ? jobs[a.job][0] : "__SINGLE__",
            })),
        ).flat(),
        skipDuplicates: true,
      });
      await tx.intake.createMany({
        data: [
          ...apps.map((a) => ({
            id: demoId(`intake:imported:${a.index}`),
            source: source(a.index),
            sourceKey: `demo:imported:${a.index}`,
            sourceOwnerId: a.record.ownerId,
            sourceGroupId: groupId(a.group),
            externalRef: `demo-response-${a.index}`,
            applicationId: a.record.id,
            selectedJobGroupId: a.record.jobGroupId,
            status: "IMPORTED" as const,
            mappingSnapshot: { jobGroupId: a.record.jobGroupId },
          })),
          ...Array.from({ length: 25 }, (_, i) => {
            const a = apps[i + 25];
            const duplicate = i >= 20;
            return {
              id: demoId(`intake:review:${i}`),
              source: source(i),
              sourceKey: `demo:review:${i}`,
              sourceOwnerId: a.record.ownerId,
              sourceGroupId: groupId(a.group),
              externalRef: `demo-source-${i}`,
              applicationId: duplicate ? a.record.id : null,
              selectedJobGroupId: i % 3 ? a.record.jobGroupId : null,
              status: duplicate
                ? ("DUPLICATE" as const)
                : (["PENDING_REVIEW", "RETRY", "EXCEPTION"] as const)[i % 3],
              errorCode: i % 3 === 2 ? "DEMO_MAPPING_MISMATCH" : null,
              payload: {
                person: {
                  email: email(a.candidate),
                  fullName: `${familyNames[a.candidate % 10]} ${givenNames[Math.floor(a.candidate / 10)]}`,
                },
              },
            };
          }),
        ],
        skipDuplicates: true,
      });
      const subjects = [
        "Ứng tuyển",
        "Bổ sung CV",
        "Xác nhận phỏng vấn",
        "Xin đổi lịch phỏng vấn",
        "Kết quả ứng tuyển",
        "Đề nghị tuyển dụng",
        "Hỏi thông tin vị trí",
        "Thư không liên quan",
      ];
      await tx.emailMessage.createMany({
        data: Array.from({ length: 30 }, (_, i) => {
          const a = apps[i + 25];
          return [0, 1].map((reply) => ({
            id: demoId(`message:${i}:${reply}`),
            googleAccountId: mailbox(a.owner),
            externalId: `demo-mail-${i}-${reply}`,
            threadId: `demo-thread-${i}`,
            sender: reply
              ? `recruiter${a.owner}@hireflow.test`
              : email(a.candidate),
            recipients: [
              reply ? email(a.candidate) : `recruiter${a.owner}@hireflow.test`,
            ],
            subject: `${reply ? "Re: " : ""}${subjects[i % subjects.length]}${i % 3 ? "" : " [HF-DEMO-001]"}`,
            body: reply
              ? "Cảm ơn bạn đã liên hệ. Đây là thư phản hồi mẫu của HireFlow."
              : "Xin chào, tôi gửi thông tin để trao đổi về vị trí tuyển dụng.",
            direction: reply ? "OUTBOUND" : "INBOUND",
            classification: reply
              ? "HR_OUTBOUND"
              : i % 3
                ? "PENDING_REVIEW"
                : "UNCLASSIFIED",
            receivedAt: day(-12 + (i % 8) + reply),
            applicationId: i % 2 ? a.record.id : null,
            attachmentMetadata:
              !reply && i % 3
                ? [{ filename: `CV-demo-${i + 1}.pdf`, size: 1024 + i }]
                : [],
          }));
        }).flat(),
        skipDuplicates: true,
      });
      await tx.document.createMany({
        data: apps.slice(0, 40).flatMap((a) =>
          Array.from({ length: a.index < 10 ? 2 : 1 }, (_, v) => ({
            id: demoId(`document:${a.index}:${v}`),
            applicationId: a.record.id,
            version: v + 1,
            storageKey: `demo-metadata-only/${a.index}/${v + 1}`,
            fileName: `CV-demo-${a.candidate + 1}-v${v + 1}.${v ? "docx" : "pdf"}`,
            mimeType: v
              ? "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
              : "application/pdf",
            ...demoDocumentMetadata(a.index, v + 1),
            source: source(a.index),
          })),
        ),
        skipDuplicates: true,
      });
      for (const application of apps.slice(0, 40)) {
        for (const version of application.index < 10 ? [1, 2] : [1]) {
          await tx.document.updateMany({
            where: {
              id: demoId(`document:${application.index}:${version - 1}`),
              applicationId: application.record.id,
              storageKey: `demo-metadata-only/${application.index}/${version}`,
            },
            data: demoDocumentMetadata(application.index, version),
          });
        }
      }
      const interviewApps = [
        ...apps
          .filter((a) => ["HIRED", "EVALUATION", "OFFER"].includes(a.status))
          .slice(0, 19),
        ...apps.filter((a) => a.status === "INTERVIEW").slice(0, 11),
      ];
      for (const [i, a] of interviewApps.entries()) {
        const interviewId = demoId(`interview:${i}`);
        const status =
          i < 19
            ? "COMPLETED"
            : i % 4 === 0
              ? "CANCELLED"
              : i % 4 === 1
                ? "PENDING"
                : "SCHEDULED";
        const startAt = day(i < 19 ? -20 + (i % 3) : 1 + (i % 7));
        await tx.interview.createMany({
          data: [
            {
              id: interviewId,
              applicationId: a.record.id,
              organizerId: a.record.ownerId,
              googleAccountId: mailbox(a.owner),
              calendarId: "demo-fixture",
              mode: i % 2 ? "ONLINE" : "OFFLINE",
              location: i % 2 ? null : "Phòng họp Hoa Sen, TP. Hồ Chí Minh",
              status,
              startAt,
              endAt: new Date(startAt.valueOf() + 3_600_000),
              timezone: "Asia/Ho_Chi_Minh",
            },
          ],
          skipDuplicates: true,
        });
        await tx.attendee.createMany({
          data: [
            {
              id: demoId(`attendee:${i}:candidate`),
              interviewId,
              email: email(a.candidate),
              type: "CANDIDATE",
              response: i % 3 ? "ACCEPTED" : "DECLINED",
            },
            {
              id: demoId(`attendee:${i}:organizer`),
              interviewId,
              email: `recruiter${a.owner}@hireflow.test`,
              type: "ORGANIZER",
              response: "ACCEPTED",
            },
            ...[0, 1].map((n) => ({
              id: demoId(`attendee:${i}:${n}`),
              interviewId,
              email: `interviewer-${n + 1}@hireflow.test`,
              type: "INTERVIEWER" as const,
              response: n ? ("NEEDS_ACTION" as const) : ("ACCEPTED" as const),
            })),
          ],
          skipDuplicates: true,
        });
        if (status !== "COMPLETED") continue;
        for (const n of [0, 1]) {
          const attendeeId = demoId(`attendee:${i}:${n}`);
          const submitted = i < 12 && (n === 0 || i < 6);
          const usedAt = submitted ? day(-1) : null;
          await tx.feedbackToken.createMany({
            data: [
              {
                id: demoId(`feedback-token:${i}:${n}`),
                attendeeId,
                tokenHash: createHash("sha256")
                  .update(`fixture-unusable:${attendeeId}`)
                  .digest("hex"),
                usedAt,
                expiresAt: day(submitted ? 1 : i % 2 ? 2 : -1),
              },
            ],
            skipDuplicates: true,
          });
          if (submitted)
            await tx.feedback.createMany({
              data: [
                {
                  id: demoId(`feedback:${i}:${n}`),
                  attendeeId,
                  technical: 3 + (i % 3),
                  communication: 4,
                  problemSolving: 4,
                  strengths: "Trình bày rõ các quyết định kỹ thuật.",
                  weaknesses: "Cần thêm ví dụ về kiểm thử tải.",
                  recommendation: i % 2 ? "HIRE" : "CONSIDER",
                  submittedAt: usedAt!,
                },
              ],
              skipDuplicates: true,
            });
        }
      }
      await seedCandidateTemplates(tx);
      await tx.template.createMany({
        data: [
          ...Array.from({ length: 10 }, (_, i) =>
            ["Lời chào ứng viên", "Theo dõi hồ sơ"].map((name, j) => ({
              id: demoId(`template:personal:${i}:${j}`),
              creatorId: recruiterId(i + 1),
              scope: "PERSONAL" as const,
              name,
              subject: `${name} · {{jobTitle}}`,
              body: "Chào {{candidateName}},\n\nTôi là {{recruiterName}}. Bạn có thể trao đổi thêm về vị trí {{jobTitle}} không?",
            })),
          ).flat(),
        ],
        skipDuplicates: true,
      });
    },
    { timeout: 60_000 },
  );
}

export async function seedCandidateTemplates(
  db: Pick<PrismaClient, "template">,
) {
  const legacyNames = [
    "Application Received",
    "Request Additional CV",
    "Interview Invitation",
    "Interview Reminder",
    "Interview Reschedule",
    "Interview Cancellation",
    "Application Rejected",
    "Job Offer",
    "Talent Pool Invitation",
  ];
  for (const group of [0, 1]) {
    for (const [index, template] of candidateTemplates.entries()) {
      const id = demoId(`template:group:${group}:${index}`);
      const legacyName = legacyNames[index];
      const legacyBody = `Chào {{candidateName}},\n\n{{companyName}} xin trao đổi với bạn về vị trí {{jobTitle}}.${index >= 2 && index <= 4 ? "\nThời gian: {{interviewTime}}. Địa điểm hoặc liên kết: {{interviewLocation}}." : ""}\n\n{{recruiterName}}`;
      await db.template.updateMany({
        where: {
          id,
          name: legacyName,
          subject: `${legacyName} · {{jobTitle}}`,
          body: legacyBody,
        },
        data: template,
      });
      await db.template.createMany({
        data: [
          {
            ...template,
            id,
            creatorId: userId(`lead${group + 1}`),
            groupId: groupId(group),
            scope: "GROUP",
          },
        ],
        skipDuplicates: true,
      });
    }
  }
}

if (require.main === module) {
  const db = demoDatabase();
  bcrypt
    .hash("12345", 12)
    .then((passwordHash) =>
      seedDemo(
        db,
        process.env.DEMO_REFERENCE_DATE ?? "2026-12-01",
        passwordHash,
      ),
    )
    .then(() =>
      console.log("Demo seed completed without external integrations."),
    )
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    })
    .finally(() => db.$disconnect());
}
