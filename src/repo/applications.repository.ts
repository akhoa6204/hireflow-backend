import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class ApplicationsRepository {
  constructor(private readonly db: Db) {}

  get candidate() {
    return this.db.candidate;
  }

  get application() {
    return this.db.application;
  }

  get decisionProposal() {
    return this.db.decisionProposal;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
