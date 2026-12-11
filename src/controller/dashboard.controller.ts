import { Controller, Get, Query } from "@nestjs/common";
import { User } from "@prisma/client";
import { Actor, Roles } from "../common/core";
import { DashboardService } from "../service/dashboard.service";

@Controller()
@Roles("ADMIN", "HR_LEAD", "RECRUITER")
export class DashboardController {
  constructor(private readonly service: DashboardService) {}

  @Get("dashboard")
  summary(@Actor() actor: User, @Query() query: unknown) {
    return this.service.summary(actor, query);
  }
}
