import { Module } from "@nestjs/common";
import { ApplicationsModule } from "./applications";
import {
  SourcesController,
  TemplatesController,
  MailController,
} from "../controller/communication.controller";
import {
  SourcesServiceHttp,
  TemplatesService,
  MailService,
  SourcesService,
} from "../service/communication.service";
import { CommunicationRepository } from "../repo/communication.repository";

@Module({
  imports: [ApplicationsModule],
  controllers: [SourcesController, TemplatesController, MailController],
  providers: [
    CommunicationRepository,
    SourcesServiceHttp,
    TemplatesService,
    MailService,
    SourcesService,
  ],
})
export class CommunicationModule {}
