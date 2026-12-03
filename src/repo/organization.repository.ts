import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class OrganizationRepository {
  constructor(private readonly db: Db) {}

  get group() {
    return this.db.group;
  }

  get invitation() {
    return this.db.invitation;
  }

  get user() {
    return this.db.user;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
