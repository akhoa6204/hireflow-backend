import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Body,
  Param,
  Query,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { cvLimit } from "../common/cv-storage";
import { User } from "@prisma/client";
import { Actor, Roles } from "../common/core";
import { ApplicationsService } from "../service/applications.service";

@Controller()
export class ApplicationsController {
  constructor(private readonly service: ApplicationsService) {}

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Get("applications/summary")
  summary(@Actor() actor: User, @Query() query: unknown) {
    return this.service.summary(actor, query);
  }

  @Roles("ADMIN", "HR_LEAD", "RECRUITER")
  @Get("applications")
  list(
    @Actor()
    u: User,
    @Query()
    q: any,
  ) {
    return this.service.list(u, q);
  }

  @Roles("HR_LEAD", "RECRUITER")
  @Post("applications")
  @UseInterceptors(
    FileInterceptor("cv", { limits: { fileSize: cvLimit, files: 1, fields: 8 } }),
  )
  create(
    @Actor() u: User,
    @Body() body: unknown,
    @UploadedFile() cv?: { originalname: string; buffer: Buffer },
  ) {
    return this.service.create(u, body, cv);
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

  @Post("applications/:id/notes")
  addNote(
    @Actor() actor: User,
    @Param("id") applicationId: string,
    @Body() body: unknown,
  ) {
    return this.service.addNote(actor, applicationId, body);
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
