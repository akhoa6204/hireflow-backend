import {
  Global,
  Module,
  Injectable,
  CanActivate,
  ExecutionContext,
  UnauthorizedException,
  ForbiddenException,
  BadRequestException,
  ConflictException,
  NotFoundException,
  createParamDecorator,
  SetMetadata,
  OnModuleDestroy,
} from "@nestjs/common";
import { Reflector } from "@nestjs/core";
import { PrismaClient, Role, User } from "@prisma/client";
import jwt from "jsonwebtoken";
import { z } from "zod";
import {
  randomBytes,
  createHash,
  createCipheriv,
  createDecipheriv,
} from "crypto";
@Injectable()
export class Db extends PrismaClient implements OnModuleDestroy {
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
export const Public = () => SetMetadata("public", true);
export const Roles = (...roles: Role[]) => SetMetadata("roles", roles);
export const Actor = createParamDecorator(
  (_d, ctx) => ctx.switchToHttp().getRequest().actor as User,
);
export function requireThat(
  condition: unknown,
  message: string,
  kind: "bad" | "forbidden" | "conflict" | "missing" = "bad",
): asserts condition {
  if (!condition) {
    const E = {
      bad: BadRequestException,
      forbidden: ForbiddenException,
      conflict: ConflictException,
      missing: NotFoundException,
    }[kind];
    throw new E(message);
  }
}
export function parse<S extends z.ZodTypeAny>(
  schema: S,
  data: unknown,
): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) throw new BadRequestException(r.error.flatten());
  return r.data;
}
export const id = z.string().uuid();
export const text = z.string().trim().min(1).max(10000);
export const email = z
  .string()
  .email()
  .transform((v) => v.trim().toLowerCase());
export const safeUser = {
  id: true,
  email: true,
  fullName: true,
  role: true,
  status: true,
  groupId: true,
  createdAt: true,
} as const;
export const token = () => randomBytes(32).toString("hex");
export const hash = (s: string) => createHash("sha256").update(s).digest("hex");
export function secret() {
  const s = process.env.JWT_SECRET;
  if (!s || s.length < 32) throw new Error("JWT_SECRET must be >=32 chars");
  return s;
}
function key() {
  const s = process.env.TOKEN_ENCRYPTION_KEY || "";
  if (!/^[a-f0-9]{64}$/i.test(s))
    throw new Error("TOKEN_ENCRYPTION_KEY must be 64 hex chars");
  return Buffer.from(s, "hex");
}
export function encrypt(s: string) {
  const iv = randomBytes(12),
    c = createCipheriv("aes-256-gcm", key(), iv);
  const out = Buffer.concat([c.update(s, "utf8"), c.final()]);
  return [iv, c.getAuthTag(), out].map((b) => b.toString("hex")).join(".");
}
export function decrypt(s: string) {
  const [iv, tag, data] = s.split(".").map((x) => Buffer.from(x, "hex"));
  const c = createDecipheriv("aes-256-gcm", key(), iv);
  c.setAuthTag(tag);
  return Buffer.concat([c.update(data), c.final()]).toString("utf8");
}
export function page(q: any) {
  return parse(
    z.object({
      page: z.coerce.number().int().min(1).default(1),
      limit: z.coerce.number().int().min(1).max(100).default(20),
    }),
    q,
  );
}
@Injectable()
export class AuthGuard implements CanActivate {
  constructor(
    private db: Db,
    private reflector: Reflector,
  ) {}
  async canActivate(c: ExecutionContext) {
    if (
      this.reflector.getAllAndOverride<boolean>("public", [
        c.getHandler(),
        c.getClass(),
      ])
    )
      return true;
    const req = c.switchToHttp().getRequest();
    let claims: any;
    try {
      const h = req.headers.authorization || "";
      if (!h.startsWith("Bearer ")) throw Error();
      claims = jwt.verify(h.slice(7), secret(), {
        algorithms: ["HS256"],
        issuer: "hireflow",
        audience: "hireflow-api",
      });
    } catch {
      throw new UnauthorizedException();
    }
    const u = await this.db.user.findUnique({ where: { id: claims.sub } });
    const session = await this.db.session.findFirst({
      where: {
        id: claims.sid,
        userId: claims.sub,
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
    });
    if (!u || u.status !== "ACTIVE" || !session)
      throw new UnauthorizedException();
    const roles = this.reflector.getAllAndOverride<Role[]>("roles", [
      c.getHandler(),
      c.getClass(),
    ]);
    if (roles && !roles.includes(u.role)) throw new ForbiddenException();
    req.actor = u;
    req.authSessionId = session.id;
    return true;
  }
}
export async function appAccess(
  db: Pick<Db, "application">,
  u: User,
  appId: string,
  write = false,
) {
  requireThat(
    u.role === "ADMIN" ? !write : Boolean(u.groupId),
    "Group access required",
    "forbidden",
  );
  const a = await db.application.findFirst({
    where: {
      id: appId,
      ...(u.role === "ADMIN" ? {} : { jobGroup: { groupId: u.groupId! } }),
      ...(u.role === "RECRUITER" ? { ownerId: u.id } : {}),
    },
    include: { jobGroup: true, candidate: true, job: true },
  });
  requireThat(a, "Application not found", "missing");
  if (write)
    requireThat(
      u.role === "HR_LEAD" || a.ownerId === u.id,
      "Owner required",
      "forbidden",
    );
  return a;
}
export async function assigned(db: Pick<Db, "jobGroup">, u: User, jg: string) {
  const g = await db.jobGroup.findFirst({
    where: {
      id: jg,
      groupId: u.groupId || undefined,
      active: true,
    },
    include: { job: true },
  });
  requireThat(
    u.groupId && u.status === "ACTIVE" && u.role !== "ADMIN" && g,
    "Job not allocated to your group",
    "forbidden",
  );
  return g;
}
@Global()
@Module({ providers: [Db], exports: [Db] })
export class CommonModule {}
