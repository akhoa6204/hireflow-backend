import { Controller, Get, Post, Query, Res } from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles, Public } from "../common/core";
import { GoogleServiceHttp } from "../service/google.service";

@Controller("google")
@Roles("HR_LEAD", "RECRUITER")
export class GoogleController {
  constructor(private readonly service: GoogleServiceHttp) {}

  @Get("status")
  status(
    @Actor()
    u: User,
  ) {
    return this.service.status(u);
  }

  @Post("connect")
  connect(
    @Actor()
    u: User,
    @Res({ passthrough: true })
    res: any,
  ) {
    return this.service.connect(u, res);
  }

  @Public()
  @Get("callback")
  async callback(
    @Query("code")
    code: string,
    @Query("state")
    state: string,
    @Res()
    res: any,
  ) {
    return this.service.callback(code, state, res);
  }

  @Post("disconnect")
  async disconnect(
    @Actor()
    u: User,
  ) {
    return this.service.disconnect(u);
  }
}
