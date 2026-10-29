import { Module } from "@nestjs/common";
import { AuthController } from "../controller/auth.controller";
import { AuthService } from "../service/auth.service";
import { AuthRepository } from "../repo/auth.repository";

@Module({
  providers: [AuthRepository, AuthService],
  controllers: [AuthController],
})
export class AuthModule {}
export { AuthController } from "../controller/auth.controller";
