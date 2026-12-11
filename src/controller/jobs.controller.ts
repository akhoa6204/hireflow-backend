import {
  Controller,
  Delete,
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
import { JobsService } from "../service/jobs.service";

@Controller()
export class JobsController {
  constructor(private readonly service: JobsService) {}

  @Roles("ADMIN", "HR_LEAD")
  @Delete("jobs/:id/groups/:groupId")
  unallocate(
    @Actor() actor: User,
    @Param("id") jobId: string,
    @Param("groupId") groupId: string,
  ) {
    return this.service.unallocate(actor, jobId, groupId);
  }

  @Get("jobs/summary")
  summary(@Actor() actor: User, @Query() query: unknown) {
    return this.service.summary(actor, query);
  }

  @Get("jobs")
  list(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.list(u, q);
  }

  @Get("jobs/:id")
  async detail(
    @Actor()
    u: User,
    @Param("id")
    jid: string,
  ) {
    return this.service.detail(u, jid);
  }

  @Roles("HR_LEAD")
  @Get("jobs/:id/assignable-users")
  assignableUsers(@Actor() actor: User, @Param("id") jobId: string) {
    return this.service.assignableUsers(actor, jobId);
  }

  @Roles("HR_LEAD")
  @Put("jobs/:id/assignments")
  assign(@Actor() actor: User, @Param("id") jobId: string, @Body() body: unknown) {
    return this.service.assign(actor, jobId, body);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Get("jobs/:id/available-groups")
  availableGroups(@Actor() actor: User, @Param("id") jobId: string) {
    return this.service.availableGroups(actor, jobId);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Post("jobs")
  create(
    @Actor()
    u: User,
    @Body()
    b: any,
  ) {
    return this.service.create(u, b);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Delete("jobs/:id")
  removeDraft(@Actor() actor: User, @Param("id") jobId: string) {
    return this.service.removeDraft(actor, jobId);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Post("jobs/:id/transition")
  async transition(
    @Actor()
    u: User,
    @Param("id")
    jid: string,
    @Body()
    b: any,
  ) {
    return this.service.transition(u, jid, b);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Patch("jobs/:id")
  async update(
    @Actor()
    u: User,
    @Param("id")
    jid: string,
    @Body()
    b: any,
  ) {
    return this.service.update(u, jid, b);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Post("jobs/:id/duplicate")
  async duplicate(
    @Actor()
    u: User,
    @Param("id")
    jid: string,
  ) {
    return this.service.duplicate(u, jid);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Put("jobs/:id/groups/:gid")
  async allocate(
    @Actor()
    u: User,
    @Param("id")
    jid: string,
    @Param("gid")
    gid: string,
    @Body()
    b: any,
  ) {
    return this.service.allocate(u, jid, gid, b);
  }
}
