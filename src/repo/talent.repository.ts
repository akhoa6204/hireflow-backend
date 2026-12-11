import { Prisma } from "@prisma/client";
import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class TalentRepository {
  constructor(private readonly db: Db) {}

  get application() {
    return this.db.application;
  }

  get user() {
    return this.db.user;
  }

  get jobGroup() {
    return this.db.jobGroup;
  }

  get intake() {
    return this.db.intake;
  }

  get statusHistory() {
    return this.db.statusHistory;
  }

  get talentEntry() {
    return this.db.talentEntry;
  }

  async findTalentApplicationIdsBySkills(
    groupId: string,
    requested: string[],
    target: string[],
    now: Date,
  ) {
    const skillArray = (skills: string[]) =>
      Prisma.sql`ARRAY[${Prisma.join(skills.map((skill) => Prisma.sql`lower(${skill})`))}]::text[]`;
    const rows = await this.db.$queryRaw<{ id: string }[]>`
      SELECT a.id
      FROM "TalentEntry" t
      JOIN "Application" a ON a.id = t."applicationId"
      JOIN "JobGroup" g ON g.id = a."jobGroupId"
      CROSS JOIN LATERAL (
        SELECT ARRAY(
          SELECT lower(btrim(skill))
          FROM jsonb_array_elements_text(
            CASE WHEN jsonb_typeof(a.skills) = 'array' THEN a.skills ELSE '[]'::jsonb END
          ) AS items(skill)
        ) AS skills
      ) normalized
      WHERE g."groupId" = ${groupId}::uuid AND a.status = 'REJECTED'
        AND t."revokedAt" IS NULL AND t."expiresAt" > ${now}
        ${requested.length ? Prisma.sql`AND normalized.skills @> ${skillArray(requested)}` : Prisma.empty}
        ${target.length ? Prisma.sql`AND normalized.skills && ${skillArray(target)}` : Prisma.empty}
    `;
    return rows.map(({ id }) => id);
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
