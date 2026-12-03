import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class AuthRepository {
  constructor(private readonly db: Db) {}

  get session() {
    return this.db.session;
  }

  get user() {
    return this.db.user;
  }

  get transaction(): Db["$transaction"] {
    return this.db.$transaction.bind(this.db);
  }
}
