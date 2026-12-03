import { Injectable } from "@nestjs/common";
import { Db } from "../common/core";

@Injectable()
export class GoogleRepository {
  constructor(private readonly db: Db) {}

  get googleAccount() {
    return this.db.googleAccount;
  }

  get user() {
    return this.db.user;
  }
}
