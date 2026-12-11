import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class DashboardRepository {
  constructor(private readonly db: Db) {}

  get application() {
    return this.db.application;
  }

  get statusHistory() {
    return this.db.statusHistory;
  }

  get jobGroup() {
    return this.db.jobGroup;
  }

  get job() {
    return this.db.job;
  }

  get interview() {
    return this.db.interview;
  }

  get decisionProposal() {
    return this.db.decisionProposal;
  }

  get intake() {
    return this.db.intake;
  }

  get user() {
    return this.db.user;
  }

  get group() {
    return this.db.group;
  }
}
