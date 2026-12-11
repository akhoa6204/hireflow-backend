import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class ApplicationsRepository {
  constructor(private readonly db: Db) {}

  get jobGroup() {
    return this.db.jobGroup;
  }

  get candidate() {
    return this.db.candidate;
  }

  get application() {
    return this.db.application;
  }

  get statusHistory() {
    return this.db.statusHistory;
  }

  get interview() {
    return this.db.interview;
  }

  get emailMessage() {
    return this.db.emailMessage;
  }

  get feedback() {
    return this.db.feedback;
  }

  get decisionProposal() {
    return this.db.decisionProposal;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
