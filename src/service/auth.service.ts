import { UnauthorizedException } from "@nestjs/common";
import { Prisma, User } from "@prisma/client";
import bcrypt from "bcryptjs";
import jwt from "jsonwebtoken";
import { z } from "zod";
import {
  parse,
  email,
  token,
  hash,
  secret,
  safeUser,
  requireThat,
} from "../common/core";
import { Injectable } from "@nestjs/common";
import { AuthRepository } from "../repo/auth.repository";

const password = z
  .string()
  .min(10)
  .max(72)
  .refine((v) => Buffer.byteLength(v) <= 72);

@Injectable()
export class AuthService {
  constructor(private readonly repository: AuthRepository) {}

  private origin(req: any) {
    requireThat(
      req.headers.origin === process.env.APP_ORIGIN,
      "Invalid origin",
      "forbidden",
    );
  }

  private async createSession(tx: Prisma.TransactionClient, userId: string) {
    const raw = token();
    const session = await tx.session.create({
      data: {
        userId,
        tokenHash: hash(raw),
        expiresAt: new Date(Date.now() + 7 * 86400000),
      },
    });
    return { raw, session };
  }

  private issue(
    { raw, session }: Awaited<ReturnType<AuthService["createSession"]>>,
    res: any,
  ) {
    res.cookie("hf_refresh", raw, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "strict",
      path: "/api/v1/auth",
      maxAge: 7 * 86400000,
    });
    return {
      accessToken: jwt.sign({ sid: session.id }, secret(), {
        subject: session.userId,
        issuer: "hireflow",
        audience: "hireflow-api",
        expiresIn: "15m",
        algorithm: "HS256",
      }),
    };
  }

  async login(
    b: any,

    req: any,

    res: any,
  ) {
    this.origin(req);
    const v = parse(
      z.object({
        email,
        password: z
          .string()
          .max(72)
          .refine((value) => Buffer.byteLength(value) <= 72),
      }),
      b,
    );
    const u = await this.repository.user.findUnique({
      where: { email: v.email },
    });
    if (
      !u ||
      u.status !== "ACTIVE" ||
      !u.passwordHash ||
      !(await bcrypt.compare(v.password, u.passwordHash))
    )
      throw new UnauthorizedException("Invalid credentials");
    const issued = await this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${u.id}::uuid FOR UPDATE`;
      const current = await tx.user.findUnique({
        where: { id: u.id },
        select: { status: true, passwordHash: true },
      });
      if (
        current?.status !== "ACTIVE" ||
        current.passwordHash !== u.passwordHash
      ) {
        throw new UnauthorizedException("Invalid credentials");
      }
      return this.createSession(tx, u.id);
    });
    return this.issue(issued, res);
  }

  async refresh(
    req: any,

    res: any,
  ) {
    this.origin(req);
    const raw = req.cookies?.hf_refresh;
    if (typeof raw !== "string") throw new UnauthorizedException();
    const s = await this.repository.session.findUnique({
      where: { tokenHash: hash(raw) },
      include: { user: true },
    });
    if (
      !s ||
      s.revokedAt ||
      s.expiresAt <= new Date() ||
      s.user.status !== "ACTIVE"
    )
      throw new UnauthorizedException();
    const issued = await this.repository.transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "User" WHERE id=${s.userId}::uuid FOR UPDATE`;
      const current = await tx.user.findUnique({
        where: { id: s.userId },
        select: { status: true },
      });
      if (current?.status !== "ACTIVE") throw new UnauthorizedException();
      const now = new Date();
      const rotated = await tx.session.updateMany({
        where: { id: s.id, revokedAt: null, expiresAt: { gt: now } },
        data: { revokedAt: now },
      });
      if (!rotated.count) throw new UnauthorizedException();
      return this.createSession(tx, s.userId);
    });
    return this.issue(issued, res);
  }

  async logout(
    req: any,

    res: any,
  ) {
    this.origin(req);
    if (typeof req.cookies?.hf_refresh === "string")
      await this.repository.session.updateMany({
        where: { tokenHash: hash(req.cookies.hf_refresh) },
        data: { revokedAt: new Date() },
      });
    res.clearCookie("hf_refresh", { path: "/api/v1/auth" });
    return { ok: true };
  }

  async accept(b: any) {
    const v = parse(z.object({ token: z.string().length(64), password }), b);
    const p = await bcrypt.hash(v.password, 12);
    return this.repository.transaction(async (t) => {
      const i = await t.invitation.findUnique({
        where: { tokenHash: hash(v.token) },
        include: { user: true },
      });
      requireThat(i && i.user.status === "INVITED", "Invalid invite");
      const r = await t.invitation.updateMany({
        where: {
          id: i.id,
          usedAt: null,
          revokedAt: null,
          expiresAt: { gt: new Date() },
        },
        data: { usedAt: new Date() },
      });
      requireThat(r.count === 1, "Expired or used invite");
      return t.user.update({
        where: { id: i.userId },
        data: { passwordHash: p, status: "ACTIVE" },
        select: safeUser,
      });
    });
  }

  me(u: User) {
    return this.repository.user.findUnique({
      where: { id: u.id },
      select: safeUser,
    });
  }

  async changePassword(actor: User, sessionId: string, body: unknown) {
    const { current, newPassword } = parse(
      z.object({
        current: z
          .string()
          .min(1)
          .max(72)
          .refine((value) => Buffer.byteLength(value) <= 72),
        newPassword: password,
      }),
      body,
    );
    if (
      !actor.passwordHash ||
      !(await bcrypt.compare(current, actor.passwordHash))
    ) {
      throw new UnauthorizedException("Invalid current password");
    }
    requireThat(current !== newPassword, "New password must be different");
    const passwordHash = await bcrypt.hash(newPassword, 12);
    return this.repository.transaction(async (tx) => {
      const updated = await tx.user.updateMany({
        where: {
          id: actor.id,
          status: "ACTIVE",
          passwordHash: actor.passwordHash,
        },
        data: { passwordHash },
      });
      requireThat(
        updated.count === 1,
        "Password or account changed; retry",
        "conflict",
      );
      await tx.session.updateMany({
        where: { userId: actor.id, id: { not: sessionId }, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      return { ok: true };
    });
  }

  update(
    u: User,

    b: any,
  ) {
    return this.repository.user.update({
      where: { id: u.id },
      data: parse(z.object({ fullName: z.string().trim().min(1).max(120) }), b),
      select: safeUser,
    });
  }
}
