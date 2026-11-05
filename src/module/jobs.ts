import { Module } from "@nestjs/common";
import { JobsController } from "../controller/jobs.controller";
import { JobsService } from "../service/jobs.service";
import { JobsRepository } from "../repo/jobs.repository";

@Module({
  providers: [JobsRepository, JobsService],
  controllers: [JobsController],
})
export class JobsModule {}

export { jobTransitions } from "../service/jobs.service";
