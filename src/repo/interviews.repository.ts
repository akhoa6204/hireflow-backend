import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class InterviewsRepository {
  constructor(private readonly db: Db) {}

  get operation() {
    return this.db.operation;
  }

  get application() {
    return this.db.application;
  }

  get attendee() {
    return this.db.attendee;
  }

  get feedback() {
    return this.db.feedback;
  }

  get feedbackToken() {
    return this.db.feedbackToken;
  }

  get user() {
    return this.db.user;
  }

  get interview() {
    return this.db.interview;
  }

  get template() {
    return this.db.template;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
