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

  get talentEntry() {
    return this.db.talentEntry;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
