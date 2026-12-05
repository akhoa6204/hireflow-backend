import { Controller, Post, Body, Req, Res, Get, Patch } from "@nestjs/common";
import { User } from "@prisma/client";
import { Public, Actor } from "../common/core";
import { AuthService } from "../service/auth.service";

@Controller()
export class AuthController {
  constructor(private readonly service: AuthService) {}

  @Public()
  @Post("auth/login")
  async login(
    @Body()
    b: any,
    @Req()
    req: any,
    @Res({ passthrough: true })
    res: any,
  ) {
    return this.service.login(b, req, res);
  }

  @Public()
  @Post("auth/password-reset")
  finishPasswordReset(
    @Body() body: unknown,
    @Req() req: any,
    @Res({ passthrough: true }) res: any,
  ) {
    return this.service.finishPasswordReset(body, req, res);
  }

  @Public()
  @Post("auth/refresh")
  async refresh(
    @Req()
    req: any,
    @Res({ passthrough: true })
    res: any,
  ) {
    return this.service.refresh(req, res);
  }

  @Public()
  @Post("auth/logout")
  async logout(
    @Req()
    req: any,
    @Res({ passthrough: true })
    res: any,
  ) {
    return this.service.logout(req, res);
  }

  @Public()
  @Post("auth/accept-invite")
  async accept(
    @Body()
    b: any,
  ) {
    return this.service.accept(b);
  }

  @Get("me")
  me(
    @Actor()
    u: User,
  ) {
    return this.service.me(u);
  }

  @Patch("me")
  update(
    @Actor()
    u: User,
    @Body()
    b: any,
  ) {
    return this.service.update(u, b);
  }

  @Post("me/password")
  changePassword(
    @Actor() actor: User,
    @Req() request: { authSessionId: string },
    @Body() body: unknown,
  ) {
    return this.service.changePassword(actor, request.authSessionId, body);
  }
}
