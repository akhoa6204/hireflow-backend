import { Module } from "@nestjs/common";
import { TalentController } from "../controller/talent.controller";
import { TalentService } from "../service/talent.service";
import { TalentRepository } from "../repo/talent.repository";

@Module({
  providers: [TalentRepository, TalentService],
  controllers: [TalentController],
})
export class TalentModule {}
