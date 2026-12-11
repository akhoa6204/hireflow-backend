import "dotenv/config";
import "reflect-metadata";
import { Module, Controller, Get, type INestApplication } from "@nestjs/common";
import { NestFactory, APP_GUARD } from "@nestjs/core";
import { SwaggerModule, DocumentBuilder } from "@nestjs/swagger";
import { ScheduleModule } from "@nestjs/schedule";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import rateLimit from "express-rate-limit";
import { CommonModule, AuthGuard, Public, secret } from "./common/core";
import { AuthModule } from "./module/auth";
import { OrganizationModule } from "./module/organization";
import { JobsModule } from "./module/jobs";
import { ApplicationsModule } from "./module/applications";
import { SystemConfigModule } from "./module/system-config";
import { GoogleModule } from "./module/google";
import { CommunicationModule } from "./module/communication";
import { InterviewsModule } from "./module/interviews";
import { DashboardModule } from "./module/dashboard";
import { TalentModule } from "./module/talent";
import {
  demoDocumentEnabled,
  localSampleDocumentsEnabled,
} from "./common/demo-document";
@Controller()
class HealthController {
  @Public()
  @Get("health")
  health() {
    return { status: "ok" };
  }
}
@Module({
  imports: [
    CommonModule,
    SystemConfigModule,
    ScheduleModule.forRoot(),
    AuthModule,
    OrganizationModule,
    JobsModule,
    ApplicationsModule,
    GoogleModule,
    CommunicationModule,
    InterviewsModule,
    TalentModule,
    DashboardModule,
  ],
  controllers: [HealthController],
  providers: [{ provide: APP_GUARD, useClass: AuthGuard }],
})
export class AppModule {}

export function configureApp(app: INestApplication) {
  app.setGlobalPrefix("api/v1");
  app.use(helmet());
  app.use(cookieParser());
  app.enableCors({ origin: process.env.APP_ORIGIN, credentials: true });
  app.use(rateLimit({ windowMs: 60000, limit: 180 }));
  app.use("/api/v1/auth/login", rateLimit({ windowMs: 60000, limit: 15 }));
  app.use(
    "/api/v1/auth/password-reset",
    rateLimit({ windowMs: 60000, limit: 15 }),
  );
  app.use("/api/v1/auth/refresh", rateLimit({ windowMs: 60000, limit: 60 }));
  app.use("/api/v1/public", rateLimit({ windowMs: 60000, limit: 30 }));
  if (process.env.NODE_ENV !== "production") {
    const doc = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle("HireFlow API")
        .setVersion("1.0")
        .addBearerAuth()
        .build(),
    );
    SwaggerModule.setup("docs", app, doc);
  }
}

async function bootstrap() {
  secret();
  const app = await NestFactory.create(AppModule, {
    logger: ["error", "warn", "log"],
  });
  configureApp(app);
  app.enableShutdownHooks();
  await app.listen(
    Number(process.env.PORT || 3000),
    demoDocumentEnabled() || localSampleDocumentsEnabled()
      ? "localhost"
      : process.env.HOST || "0.0.0.0",
  );
}
if (require.main === module) void bootstrap();
