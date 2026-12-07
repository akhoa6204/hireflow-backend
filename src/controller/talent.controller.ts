import { Body, Controller, Get, Post, Param, Query } from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles } from "../common/core";
import { TalentService } from "../service/talent.service";

@Controller()
@Roles("HR_LEAD", "RECRUITER")
export class TalentController {
  constructor(private readonly service: TalentService) {}

  @Post("applications/:id/talent-pool")
  add(
    @Actor() actor: User,
    @Param("id") applicationId: string,
    @Body() body: unknown,
  ) {
    return this.service.add(actor, applicationId, body);
  }

  @Post("talent-pool/:id/reinvite")
  reinvite(
    @Actor() actor: User,
    @Param("id") entryId: string,
    @Body() body: unknown,
  ) {
    return this.service.reinvite(actor, entryId, body);
  }

  @Get("talent-pool")
  async list(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.list(u, q);
  }

  @Post("talent-pool/:id/revoke")
  async revoke(
    @Actor()
    u: User,
    @Param("id")
    tid: string,
  ) {
    return this.service.revoke(u, tid);
  }

  @Get("reports/recruitment")
  async report(
    @Actor()
    u: User,
    @Query() query: unknown,
  ) {
    return this.service.report(u, query);
  }
}
