import { Module, Global } from "@nestjs/common";
import { GoogleController } from "../controller/google.controller";
import { GoogleServiceHttp, GoogleService } from "../service/google.service";
import { GoogleRepository } from "../repo/google.repository";

@Global()
@Module({
  controllers: [GoogleController],
  providers: [GoogleRepository, GoogleServiceHttp, GoogleService],
  exports: [GoogleService],
})
export class GoogleModule {}

export { GoogleService } from "../service/google.service";
