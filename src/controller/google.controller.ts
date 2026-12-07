import { Body, Controller, Get, Header, Patch, Param, Post, Query, Res } from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles, Public } from "../common/core";
import { DriveBackupService } from "../service/drive-backup.service";
import { GoogleServiceHttp } from "../service/google.service";

@Controller("google")
@Roles("HR_LEAD", "RECRUITER")
export class GoogleController {
  constructor(
    private readonly service: GoogleServiceHttp,
    private readonly driveBackup: DriveBackupService,
  ) {}

  @Roles("HR_LEAD")
  @Get("drive-backup-status")
  driveBackupStatus(@Actor() actor: User) {
    return this.driveBackup.summary(actor);
  }

  @Roles("HR_LEAD")
  @Post("drive-backup-retry")
  retryDriveBackup(@Actor() actor: User) {
    return this.driveBackup.retryFailed(actor);
  }

  @Roles("ADMIN")
  @Get("groups/:id/drive-backup-status")
  groupDriveBackupStatus(@Actor() actor: User, @Param("id") groupId: string) {
    return this.driveBackup.summary(actor, groupId);
  }

  @Roles("ADMIN")
  @Post("groups/:id/drive-backup-retry")
  retryGroupDriveBackup(@Actor() actor: User, @Param("id") groupId: string) {
    return this.driveBackup.retryFailed(actor, groupId);
  }

  @Roles("HR_LEAD")
  @Patch("drive-backup-folder")
  setDriveBackupFolder(@Actor() actor: User, @Body() body: unknown) {
    return this.driveBackup.setFolder(actor, body);
  }

  @Roles("ADMIN")
  @Patch("groups/:id/drive-backup-folder")
  setGroupDriveBackupFolder(@Actor() actor: User, @Param("id") groupId: string, @Body() body: unknown) {
    return this.driveBackup.setFolder(actor, body, groupId);
  }

  @Roles("HR_LEAD")
  @Get("drive-picker-config")
  @Header("Cache-Control", "no-store")
  drivePickerConfig() {
    return this.service.drivePickerConfig();
  }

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
    @Query("returnTo") returnTo: string,
    @Res({ passthrough: true })
    res: any,
  ) {
    return this.service.connect(u, res, returnTo);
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
