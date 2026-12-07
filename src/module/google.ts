import { Module, Global } from "@nestjs/common";
import { GoogleController } from "../controller/google.controller";
import { GoogleServiceHttp, GoogleService } from "../service/google.service";
import { GoogleRepository } from "../repo/google.repository";
import { DriveBackupService } from "../service/drive-backup.service";

@Global()
@Module({
  controllers: [GoogleController],
  providers: [DriveBackupService, GoogleRepository, GoogleServiceHttp, GoogleService],
  exports: [GoogleService],
})
export class GoogleModule {}

export { GoogleService } from "../service/google.service";
