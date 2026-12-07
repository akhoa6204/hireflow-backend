import {
  BadRequestException,
  ConflictException,
  Injectable,
} from "@nestjs/common";
import { Prisma, SystemConfig } from "@prisma/client";
import {
  createCipheriv,
  createDecipheriv,
  hkdfSync,
  randomBytes,
} from "node:crypto";
import { Db, requireThat } from "../common/core";
import {
  ConfigCategory,
  ConfigKey,
  ConfigValues,
  configKeys,
  inheritedConfig,
  registry,
} from "../common/system-config-registry";

const systemKey = () => {
  const key = process.env.TOKEN_ENCRYPTION_KEY || "";
  requireThat(
    /^[a-f0-9]{64}$/i.test(key),
    "Configuration encryption key unavailable",
  );
  return Buffer.from(
    hkdfSync(
      "sha256",
      Buffer.from(key, "hex"),
      Buffer.alloc(0),
      "hireflow/system-config/v1",
      32,
    ),
  );
};

function seal(key: ConfigKey, value: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", systemKey(), nonce);
  cipher.setAAD(Buffer.from(key));
  const encrypted = Buffer.concat([
    cipher.update(value, "utf8"),
    cipher.final(),
  ]);
  return [
    "v1",
    nonce.toString("hex"),
    cipher.getAuthTag().toString("hex"),
    encrypted.toString("hex"),
  ].join(".");
}

function unseal(key: ConfigKey, value: string) {
  const [version, nonce, tag, encrypted] = value.split(".");
  if (version !== "v1" || !nonce || !tag || encrypted === undefined)
    throw new Error("Invalid system configuration ciphertext");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    systemKey(),
    Buffer.from(nonce, "hex"),
  );
  decipher.setAAD(Buffer.from(key));
  decipher.setAuthTag(Buffer.from(tag, "hex"));
  return Buffer.concat([
    decipher.update(Buffer.from(encrypted, "hex")),
    decipher.final(),
  ]).toString("utf8");
}

type Row = SystemConfig & { updatedBy?: { fullName: string } | null };
function resolveValues(rows: Row[]) {
  const values = inheritedConfig();
  for (const row of rows) {
    const key = row.key as ConfigKey;
    if (!Object.hasOwn(registry, key)) continue;
    const definition = registry[key];
    const raw = definition.isSensitive ? unseal(key, row.value) : row.value;
    (values as Record<ConfigKey, unknown>)[key] =
      definition.dataType === "string" ? raw : JSON.parse(raw);
  }
  return values;
}

const groups = {
  google: ["GOOGLE_CLIENT_ID", "GOOGLE_CLIENT_SECRET", "GOOGLE_REDIRECT_URI"],
  cloudinary: [
    "CLOUDINARY_CLOUD_NAME",
    "CLOUDINARY_API_KEY",
    "CLOUDINARY_API_SECRET",
  ],
  smtp: ["SMTP_HOST", "SMTP_FROM"],
} as const;

export function integrationReady(
  category: keyof typeof groups,
  values: ConfigValues,
) {
  return groups[category].every((key) => Boolean(values[key]));
}

function validateGroup(category: ConfigCategory, values: ConfigValues) {
  if (category === "company") return;
  const consistent = (group: keyof typeof groups, enabled: boolean) => {
    const keys = groups[group];
    if (
      enabled &&
      keys.some((key) => Boolean(values[key])) &&
      !integrationReady(group, values)
    ) {
      throw new BadRequestException(
        "Cần điền đầy đủ các trường bắt buộc của tích hợp.",
      );
    }
  };
  if (category === "google" || category === "system")
    consistent("google", Boolean(values.GOOGLE_ENABLED));
  if (category === "cloudinary" || category === "system")
    consistent("cloudinary", Boolean(values.CLOUDINARY_ENABLED));
  if (category === "smtp" || category === "system") {
    consistent("smtp", Boolean(values.SMTP_ENABLED));
    if (Boolean(values.SMTP_USER) !== Boolean(values.SMTP_PASS)) {
      throw new BadRequestException(
        "SMTP cần cả tài khoản và mật khẩu, hoặc để trống cả hai.",
      );
    }
  }
  if (
    category === "system" &&
    values.GOOGLE_ENABLED &&
    (values.SYNC_ENABLED || values.CALENDAR_SYNC_ENABLED) &&
    !integrationReady("google", values)
  ) {
    throw new BadRequestException(
      "Cấu hình Google OAuth trước khi bật đồng bộ.",
    );
  }
}

@Injectable()
export class SystemConfigService {
  constructor(private readonly db: Db) {}

  private cache?: { expires: number; values: ConfigValues };
  private pending?: Promise<ConfigValues>;
  private generation = 0;

  snapshot(): Promise<ConfigValues> {
    if (this.cache && this.cache.expires > Date.now())
      return Promise.resolve(this.cache.values);
    if (this.pending) return this.pending;
    const generation = this.generation;
    const request = this.db.systemConfig
      .findMany()
      .then((rows) => {
        const values = Object.freeze(resolveValues(rows));
        if (generation === this.generation)
          this.cache = { expires: Date.now() + 10_000, values };
        return values;
      })
      .finally(() => {
        if (this.pending === request) this.pending = undefined;
      });
    return (this.pending = request);
  }

  private invalidate() {
    this.generation++;
    this.cache = undefined;
    this.pending = undefined;
  }

  async list(category?: ConfigCategory) {
    const rows = await this.db.systemConfig.findMany({
      include: { updatedBy: { select: { fullName: true } } },
    });
    const values = resolveValues(rows);
    const byKey = new Map(rows.map((row) => [row.key, row]));
    return configKeys
      .filter((key) => !category || registry[key].category === category)
      .map((key) => {
        const { category, dataType, isSensitive, description } = registry[key];
        const row = byKey.get(key);
        return {
          key,
          category,
          dataType,
          isSensitive,
          description,
          value: isSensitive ? null : values[key],
          configured: values[key] !== "" && values[key] !== undefined,
          source: row
            ? "database"
            : process.env[key] !== undefined
              ? "environment"
              : "default",
          updatedAt: row?.updatedAt ?? null,
          updatedBy: row?.updatedBy?.fullName ?? null,
        };
      });
  }

  async update(
    category: ConfigCategory,
    data: Record<string, unknown>,
    actorId: string,
    verified?: ConfigValues,
  ) {
    const changes = this.changes(category, data);
    try {
      await this.db.$transaction(
        async (tx) => {
          const values = resolveValues(await tx.systemConfig.findMany());
          const proposed = { ...values, ...changes };
          this.validateChange(category, values, proposed, changes);
          if (
            verified &&
            configKeys.some(
              (key) =>
                registry[key].category === category &&
                verified[key] !== proposed[key],
            )
          ) {
            throw new ConflictException(
              "Cấu hình vừa thay đổi. Kiểm tra lại kết nối trước khi lưu.",
            );
          }
          for (const [name, value] of Object.entries(changes)) {
            const key = name as ConfigKey;
            const entry = this.entry(key, value, actorId);
            await tx.systemConfig.upsert({
              where: { key },
              create: entry,
              update: entry,
            });
          }
        },
        { isolationLevel: "Serializable" },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === "P2034"
      ) {
        throw new ConflictException(
          "Cấu hình vừa thay đổi. Tải lại trang và thử lại.",
        );
      }
      throw error;
    }
    this.invalidate();
    return this.list(category);
  }

  async preview(category: ConfigCategory, data: Record<string, unknown>) {
    const current = await this.snapshot();
    const changes = this.changes(category, data);
    const proposed = { ...current, ...changes };
    this.validateChange(category, current, proposed, changes);
    return proposed;
  }

  private validateChange(
    category: ConfigCategory,
    current: ConfigValues,
    proposed: ConfigValues,
    changes: Record<string, unknown>,
  ) {
    if (
      category === "smtp" &&
      current.SMTP_PASS &&
      (current.SMTP_HOST !== proposed.SMTP_HOST ||
        current.SMTP_PORT !== proposed.SMTP_PORT)
    ) {
      requireThat(
        changes.SMTP_USER && changes.SMTP_PASS,
        "Nhập lại thông tin xác thực khi đổi máy chủ hoặc cổng SMTP.",
      );
    }
    validateGroup(category, proposed);
  }

  private changes(category: ConfigCategory, data: Record<string, unknown>) {
    const changes: Record<string, string | boolean | number> = {};
    for (const [name, value] of Object.entries(data)) {
      const key = name as ConfigKey;
      requireThat(
        Object.hasOwn(registry, key) && registry[key].category === category,
        "Cấu hình không được hỗ trợ.",
      );
      const definition = registry[key];
      const result = definition.schema.safeParse(value);
      requireThat(result.success, `Giá trị không hợp lệ cho ${key}.`);
      if (definition.isSensitive && value === "") continue;
      changes[key] = result.data as string | boolean | number;
    }
    return changes;
  }

  private entry(
    key: ConfigKey,
    value: string | boolean | number,
    updatedById?: string,
  ) {
    const { category, dataType, description, isSensitive } = registry[key];
    return {
      key,
      category,
      dataType,
      description,
      isSensitive,
      updatedById,
      value: isSensitive ? seal(key, String(value)) : String(value),
    };
  }

  async importEnvironment(dryRun: boolean) {
    const existing = new Set(
      (await this.db.systemConfig.findMany({ select: { key: true } })).map(
        (row) => row.key,
      ),
    );
    const inherited = inheritedConfig();
    const keys = configKeys.filter(
      (key) =>
        !existing.has(key) &&
        (process.env[key] !== undefined ||
          (key === "CALENDAR_SYNC_ENABLED" &&
            process.env.SYNC_ENABLED !== undefined)),
    );
    for (const key of keys) {
      requireThat(
        registry[key].schema.safeParse(inherited[key]).success,
        `Giá trị ENV không hợp lệ cho ${key}.`,
      );
    }
    if (!dryRun && keys.length) {
      await this.db.systemConfig.createMany({
        data: keys.map((key) => this.entry(key, inherited[key])),
        skipDuplicates: true,
      });
      this.invalidate();
    }
    return { keys, dryRun };
  }
}
