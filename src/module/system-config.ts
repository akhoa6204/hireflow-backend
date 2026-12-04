import { Global, Module } from "@nestjs/common";
import { SystemConfigController } from "../controller/system-config.controller";
import { IntegrationCheckService } from "../service/integration-check.service";
import { SystemConfigService } from "../service/system-config.service";

@Global()
@Module({
  controllers: [SystemConfigController],
  providers: [SystemConfigService, IntegrationCheckService],
  exports: [SystemConfigService],
})
export class SystemConfigModule {}
