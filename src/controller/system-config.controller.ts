import { Body, Controller, Get, Param, Post, Put } from "@nestjs/common";
import { User } from "@prisma/client";
import { z } from "zod";
import { Actor, parse, requireThat, Roles } from "../common/core";
import { categories, ConfigValues } from "../common/system-config-registry";
import {
  integrationReady,
  SystemConfigService,
} from "../service/system-config.service";
import { IntegrationCheckService } from "../service/integration-check.service";

const categoryDto = z.enum(categories);
const updateDto = z.strictObject({ values: z.record(z.string(), z.unknown()) });
const testCategoryDto = z.enum(["google", "cloudinary", "smtp"]);

@Roles("ADMIN")
@Controller("system-config")
export class SystemConfigController {
  constructor(
    private readonly service: SystemConfigService,
    private readonly checks: IntegrationCheckService,
  ) {}

  @Get()
  list() {
    return this.service.list();
  }

  @Get("integrations/status")
  status() {
    return this.checks.status();
  }

  @Get(":category")
  category(@Param("category") category: string) {
    return this.service.list(parse(categoryDto, category));
  }

  @Put(":category")
  async update(
    @Actor() user: User,
    @Param("category") category: string,
    @Body() body: unknown,
  ) {
    const group = parse(categoryDto, category);
    const { values } = parse(updateDto, body);
    let verified: ConfigValues | undefined;
    if (group === "google" || group === "cloudinary" || group === "smtp") {
      const proposed = await this.service.preview(group, values);
      const pickerOnly = group === "google" && Object.keys(values).every((key) =>
        key === "GOOGLE_PICKER_PROJECT_NUMBER" || key === "GOOGLE_PICKER_API_KEY",
      );
      if (!pickerOnly && integrationReady(group, proposed)) {
        const result = await this.checks.test(group, proposed);
        requireThat(result.ok, result.message);
      }
      verified = proposed;
    }
    return this.service.update(group, values, user.id, verified);
  }

  @Post(":category/test")
  async test(@Param("category") category: string, @Body() body: unknown) {
    const group = parse(testCategoryDto, category);
    return this.checks.test(
      group,
      await this.service.preview(group, parse(updateDto, body).values),
    );
  }
}
