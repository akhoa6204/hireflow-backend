import { Module } from "@nestjs/common";
import { DashboardController } from "../controller/dashboard.controller";
import { DashboardRepository } from "../repo/dashboard.repository";
import { DashboardService } from "../service/dashboard.service";

@Module({
  providers: [DashboardRepository, DashboardService],
  controllers: [DashboardController],
})
export class DashboardModule {}
