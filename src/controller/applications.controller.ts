import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
} from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles } from "../common/core";
import { ApplicationsService } from "../service/applications.service";

@Controller()
export class ApplicationsController {
  constructor(private readonly service: ApplicationsService) {}

  @Roles("HR_LEAD", "RECRUITER")
  @Get("applications")
  list(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.list(u, q);
  }

  @Get("applications/:id")
  async detail(
    @Actor()
    u: User,
    @Param("id")
    a: string,
  ) {
    return this.service.detail(u, a);
  }

  @Patch("applications/:id/profile")
  async profile(
    @Actor()
    u: User,
    @Param("id")
    a: string,
    @Body()
    b: any,
  ) {
    return this.service.profile(u, a, b);
  }

  @Roles("HR_LEAD")
  @Put("applications/:id/owner")
  async owner(
    @Actor()
    u: User,
    @Param("id")
    a: string,
    @Body()
    b: any,
  ) {
    return this.service.owner(u, a, b);
  }

  @Post("applications/:id/transition")
  async transition(
    @Actor()
    u: User,
    @Param("id")
    a: string,
    @Body()
    b: any,
  ) {
    return this.service.transition(u, a, b);
  }

  @Post("applications/:id/proposals")
  async proposal(
    @Actor()
    u: User,
    @Param("id")
    a: string,
    @Body()
    b: any,
  ) {
    return this.service.proposal(u, a, b);
  }

  @Roles("HR_LEAD")
  @Post("proposals/:id/review")
  async review(
    @Actor()
    u: User,
    @Param("id")
    pid: string,
    @Body()
    b: any,
  ) {
    return this.service.review(u, pid, b);
  }
}
