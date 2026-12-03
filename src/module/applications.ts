import { Module } from "@nestjs/common";
import { ApplicationsController } from "../controller/applications.controller";
import {
  ApplicationsService,
  IntakeService,
} from "../service/applications.service";
import { ApplicationsRepository } from "../repo/applications.repository";

@Module({
  controllers: [ApplicationsController],
  providers: [ApplicationsRepository, ApplicationsService, IntakeService],
  exports: [IntakeService],
})
export class ApplicationsModule {}

export { IntakeService, next } from "../service/applications.service";
