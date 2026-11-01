import { Module } from "@nestjs/common";
import { OrganizationController } from "../controller/organization.controller";
import { OrganizationService } from "../service/organization.service";
import { OrganizationRepository } from "../repo/organization.repository";

@Module({
  providers: [OrganizationRepository, OrganizationService],
  controllers: [OrganizationController],
})
export class OrganizationModule {}
