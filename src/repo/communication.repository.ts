import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class CommunicationRepository {
  constructor(private readonly db: Db) {}

  get application() {
    return this.db.application;
  }

  get document() {
    return this.db.document;
  }

  get decisionProposal() {
    return this.db.decisionProposal;
  }

  get emailMessage() {
    return this.db.emailMessage;
  }

  get googleAccount() {
    return this.db.googleAccount;
  }

  get googleForm() {
    return this.db.googleForm;
  }

  get intake() {
    return this.db.intake;
  }

  get interview() {
    return this.db.interview;
  }

  get jobGroup() {
    return this.db.jobGroup;
  }

  get operation() {
    return this.db.operation;
  }

  get template() {
    return this.db.template;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
