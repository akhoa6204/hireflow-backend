import { Module } from "@nestjs/common";
import { InterviewController } from "../controller/interviews.controller";
import { InterviewService, CalendarSync } from "../service/interviews.service";
import { InterviewsRepository } from "../repo/interviews.repository";

@Module({
  controllers: [InterviewController],
  providers: [InterviewsRepository, InterviewService, CalendarSync],
})
export class InterviewsModule {}
