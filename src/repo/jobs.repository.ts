import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class JobsRepository {
  constructor(private readonly db: Db) {}

  get job() {
    return this.db.job;
  }

  get jobGroup() {
    return this.db.jobGroup;
  }

  get application() {
    return this.db.application;
  }

  get user() {
    return this.db.user;
  }

  get group() {
    return this.db.group;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
