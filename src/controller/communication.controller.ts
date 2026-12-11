import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
} from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles } from "../common/core";
import {
  SourcesServiceHttp,
  TemplatesService,
  MailService,
} from "../service/communication.service";

@Controller()
@Roles("HR_LEAD", "RECRUITER")
export class SourcesController {
  constructor(private readonly service: SourcesServiceHttp) {}

  @Get("notifications")
  notifications(@Actor() actor: User) {
    return this.service.notifications(actor);
  }

  @Post("forms/inspect")
  async inspect(
    @Actor()
    u: User,
    @Body()
    b: any,
  ) {
    return this.service.inspect(u, b);
  }

  @Get("forms")
  async list(
    @Actor()
    u: User,
  ) {
    return this.service.list(u);
  }

  @Post("forms")
  async connect(
    @Actor()
    u: User,
    @Body()
    b: any,
  ) {
    return this.service.connect(u, b);
  }

  @Roles("ADMIN", "HR_LEAD")
  @Get("forms/team")
  teamForms(@Actor() actor: User, @Query() query: unknown) {
    return this.service.teamForms(actor, query);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Get("forms/:id")
  formDetail(@Actor() actor: User, @Param("id") formId: string) {
    return this.service.formDetail(actor, formId);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Get("forms/:id/questions")
  formQuestions(@Actor() actor: User, @Param("id") formId: string) {
    return this.service.formQuestions(actor, formId);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Patch("forms/:id")
  updateForm(
    @Actor() actor: User,
    @Param("id") formId: string,
    @Body() body: unknown,
  ) {
    return this.service.updateForm(actor, formId, body);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Post("forms/:id/sync")
  syncForm(@Actor() actor: User, @Param("id") formId: string) {
    return this.service.syncForm(actor, formId);
  }

  @Post("intakes/:id/retry")
  retryIntake(@Actor() actor: User, @Param("id") intakeId: string) {
    return this.service.retryIntake(actor, intakeId);
  }

  @Get("intakes/:id/cv")
  formCv(
    @Actor() actor: User,
    @Param("id") intakeId: string,
    @Query("preview") preview: string,
    @Res() response: any,
  ) {
    return this.service.formCv(actor, intakeId, preview === "true", response);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Post("forms/:id/disconnect")
  async disconnect(
    @Actor()
    u: User,
    @Param("id")
    id: string,
  ) {
    return this.service.disconnect(u, id);
  }

  @Get("inbox/messages")
  async inbox(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.inbox(u, q);
  }

  @Get("intakes/summary")
  intakeSummary(@Actor() actor: User) {
    return this.service.intakeSummary(actor);
  }

  @Get("intakes")
  async intakes(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.intakes(u, q);
  }

  @Get("inbox/messages/:id")
  messageDetail(@Actor() actor: User, @Param("id") messageId: string) {
    return this.service.messageDetail(actor, messageId);
  }

  @Get("inbox/messages/:id/attachments/:index")
  attachment(
    @Actor() actor: User,
    @Param("id") messageId: string,
    @Param("index") index: string,
    @Query("preview") preview: string | undefined,
    @Res() response: any,
  ) {
    return this.service.attachment(
      actor,
      messageId,
      index,
      preview === "true",
      response,
    );
  }

  @Post("intakes/:id/approve")
  async approve(
    @Actor()
    u: User,
    @Param("id")
    rid: string,
    @Body()
    b: any,
  ) {
    return this.service.approve(u, rid, b);
  }

  @Post("intakes/:id/ignore")
  async ignore(
    @Actor()
    u: User,
    @Param("id")
    rid: string,
  ) {
    return this.service.ignore(u, rid);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Get("documents/:id/download")
  async download(
    @Actor()
    u: User,
    @Param("id")
    did: string,
    @Query("preview")
    preview: string | undefined,
    @Res()
    res: any,
  ) {
    return this.service.download(u, did, res, preview === "true");
  }
}

@Controller("templates")
@Roles("HR_LEAD", "RECRUITER")
export class TemplatesController {
  constructor(private readonly service: TemplatesService) {}

  @Get()
  list(
    @Actor()
    u: User,
  ) {
    return this.service.list(u);
  }

  @Post()
  create(
    @Actor()
    u: User,
    @Body()
    b: any,
  ) {
    return this.service.create(u, b);
  }

  @Patch(":id")
  async update(
    @Actor()
    u: User,
    @Param("id")
    tid: string,
    @Body()
    b: any,
  ) {
    return this.service.update(u, tid, b);
  }

  @Delete(":id")
  async remove(
    @Actor()
    u: User,
    @Param("id")
    tid: string,
  ) {
    return this.service.remove(u, tid);
  }
}

@Controller()
@Roles("HR_LEAD", "RECRUITER")
export class MailController {
  constructor(private readonly service: MailService) {}

  @Get("operations/:id")
  operationStatus(@Actor() actor: User, @Param("id") operationId: string) {
    return this.service.operationStatus(actor, operationId);
  }

  @Post("templates/:id/preview")
  async preview(
    @Actor()
    u: User,
    @Param("id")
    tid: string,
    @Body()
    b: any,
  ) {
    return this.service.preview(u, tid, b);
  }

  @Post("applications/:id/emails")
  async send(
    @Actor()
    u: User,
    @Param("id")
    aid: string,
    @Body()
    b: any,
  ) {
    return this.service.send(u, aid, b);
  }
}
