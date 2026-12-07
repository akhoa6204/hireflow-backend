import {
  Controller,
  Get,
  Patch,
  Post,
  Body,
  Param,
  Query,
} from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Public } from "../common/core";
import { InterviewService } from "../service/interviews.service";

@Controller()
export class InterviewController {
  constructor(private readonly service: InterviewService) {}

  @Patch("interviews/:id")
  reschedule(
    @Actor() actor: User,
    @Param("id") interviewId: string,
    @Body() body: unknown,
  ) {
    return this.service.reschedule(actor, interviewId, body);
  }

  @Post("applications/:id/interviews")
  async schedule(
    @Actor()
    u: User,
    @Param("id")
    aid: string,
    @Body()
    b: any,
  ) {
    return this.service.schedule(u, aid, b);
  }

  @Get("interviews")
  async list(
    @Actor()
    u: User,
    @Query() query: unknown,
  ) {
    return this.service.list(u, query);
  }

  @Post("interviews/:id/complete")
  async complete(
    @Actor()
    u: User,
    @Param("id")
    iid: string,
  ) {
    return this.service.complete(u, iid);
  }

  @Post("interviews/:id/cancel")
  async cancel(
    @Actor()
    u: User,
    @Param("id")
    iid: string,
  ) {
    return this.service.cancel(u, iid);
  }

  @Post("interviews/:id/feedback-links")
  async links(
    @Actor()
    u: User,
    @Param("id")
    iid: string,
    @Body()
    b: any,
  ) {
    return this.service.links(u, iid, b);
  }

  @Public()
  @Get("public/feedback")
  async view(
    @Query("token")
    raw: string,
  ) {
    return this.service.view(raw);
  }

  @Public()
  @Post("public/feedback")
  async feedback(
    @Body()
    b: any,
  ) {
    return this.service.feedback(b);
  }
}
