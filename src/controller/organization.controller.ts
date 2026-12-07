import {
  Controller,
  Delete,
  Get,
  Patch,
  Post,
  Put,
  Body,
  Param,
  Query,
} from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles } from "../common/core";
import { OrganizationService } from "../service/organization.service";

@Controller()
export class OrganizationController {
  constructor(private readonly service: OrganizationService) {}

  @Roles("ADMIN", "HR_LEAD")
  @Get("users")
  list(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.list(u, q);
  }

  @Roles("HR_LEAD", "RECRUITER")
  @Post("me/group/leave")
  leaveGroup(@Actor() actor: User) {
    return this.service.leaveGroup(actor);
  }

  @Get("groups")
  groups(
    @Actor()
    u: User,
  ) {
    return this.service.groups(u);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Get("users/:id")
  userDetail(@Actor() actor: User, @Param("id") userId: string) {
    return this.service.userDetail(actor, userId);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Get("groups/:id/lead-transition")
  leadTransition(@Actor() actor: User, @Param("id") groupId: string) {
    return this.service.leadTransition(actor, groupId);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Post("groups/:id/lead-transition")
  startLeadTransition(@Actor() actor: User, @Param("id") groupId: string, @Body() body: unknown) {
    return this.service.startLeadTransition(actor, groupId, body);
  }

  @Roles("ADMIN")
  @Post("groups/:id/lead-appointment")
  appointGroupLead(@Actor() actor: User, @Param("id") groupId: string, @Body() body: unknown) {
    return this.service.appointGroupLead(actor, groupId, body);
  }

  @Get("groups/:id")
  groupDetail(@Actor() actor: User, @Param("id") groupId: string) {
    return this.service.groupDetail(actor, groupId);
  }

  @Roles("ADMIN")
  @Post("users/:id/password-reset")
  resetPassword(@Actor() actor: User, @Param("id") userId: string) {
    return this.service.resetPassword(actor, userId);
  }

  @Roles("ADMIN")
  @Patch("users/:id")
  updateUser(
    @Actor() actor: User,
    @Param("id") userId: string,
    @Body() body: unknown,
  ) {
    return this.service.updateUser(actor, userId, body);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Post("users/:id/handover")
  handover(
    @Actor() actor: User,
    @Param("id") userId: string,
    @Body() body: unknown,
  ) {
    return this.service.handover(actor, userId, body);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Delete("groups/:id/members/:userId")
  removeMember(
    @Actor() actor: User,
    @Param("id") groupId: string,
    @Param("userId") userId: string,
  ) {
    return this.service.removeMember(actor, groupId, userId);
  }

  @Roles("ADMIN")
  @Post("groups")
  create(
    @Body()
    b: any,
  ) {
    return this.service.create(b);
  }

  @Roles("HR_LEAD")
  @Get("groups/:id/available-members")
  availableMembers(@Actor() actor: User, @Param("id") groupId: string) {
    return this.service.availableMembers(actor, groupId);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Patch("groups/:id")
  updateGroup(
    @Actor() actor: User,
    @Param("id") groupId: string,
    @Body() body: unknown,
  ) {
    return this.service.updateGroup(actor, groupId, body);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Put("groups/:id/members/:uid")
  async member(
    @Actor()
    u: User,
    @Param("id")
    g: string,
    @Param("uid")
    uid: string,
  ) {
    return this.service.member(u, g, uid);
  }

  @Roles("ADMIN")
  @Post("users/invitations")
  async invite(
    @Actor()
    u: User,
    @Body()
    b: any,
  ) {
    return this.service.invite(u, b);
  }

  @Roles("ADMIN")
  @Post("users/:id/deactivate")
  async deactivate(
    @Actor()
    u: User,
    @Param("id")
    uid: string,
  ) {
    return this.service.deactivate(u, uid);
  }

  @Roles("ADMIN")
  @Post("users/:id/reactivate")
  reactivate(@Actor() actor: User, @Param("id") userId: string) {
    return this.service.reactivate(actor, userId);
  }

  @Roles("ADMIN")
  @Get("reports/accounts")
  async accounts(@Query("summary") summary?: string) {
    return this.service.accounts(summary === "true");
  }
}
