import { randomUUID } from 'node:crypto';
import { Injectable, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { SignOptions } from 'jsonwebtoken';
import { RedisKeys, RedisService, RedisTtlSeconds } from '@org/redis';
import { AppLoggerService } from '@org/logger';
import { UserRole } from '@org/shared';

export interface RefreshTokenPayload {
  sub: string;
  jti: string;
  type: 'refresh';
}

export type SessionKind = 'user' | 'admin';

/**
 * `expiresIn` is typed as a `ms`-style template literal, which an env-sourced
 * string can never satisfy statically. The env schema already constrains these
 * vars, so the value is asserted rather than re-parsed here.
 */
const toExpiresIn = (value: string): SignOptions['expiresIn'] =>
  value as SignOptions['expiresIn'];

export interface IssuedTokenPair {
  accessToken: string;
  refreshToken: string;
  expiresIn: number;
}

/**
 * Issues and rotates JWT pairs. Access tokens are stateless (validated by
 * `JwtStrategy` in every service); refresh tokens are additionally checked
 * against a single "current jti" held in Redis, which is what makes rotation
 * and reuse-detection possible (docs/ARCHITECTURE_AUDIT.md Phase 2).
 */
@Injectable()
export class TokenService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
    private readonly logger: AppLoggerService,
  ) {
    this.logger.setContext(TokenService.name);
  }

  private sessionKey(subjectId: string, kind: SessionKind): string {
    return kind === 'admin'
      ? RedisKeys.adminSession(subjectId)
      : RedisKeys.session(subjectId);
  }

  private sessionTtl(kind: SessionKind): number {
    return kind === 'admin'
      ? RedisTtlSeconds.ADMIN_SESSION
      : RedisTtlSeconds.SESSION;
  }

  async issueTokenPair(
    subjectId: string,
    role: UserRole,
    kind: SessionKind,
  ): Promise<IssuedTokenPair> {
    const accessExpiresIn = this.config.getOrThrow<string>('JWT_EXPIRES_IN');
    const accessToken = this.jwt.sign(
      { sub: subjectId, role, type: 'access' },
      {
        secret: this.config.getOrThrow<string>('JWT_SECRET'),
        expiresIn: toExpiresIn(accessExpiresIn),
      },
    );

    const jti = randomUUID();
    const refreshToken = this.jwt.sign(
      { sub: subjectId, jti, type: 'refresh' },
      {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
        expiresIn: toExpiresIn(
          this.config.getOrThrow<string>('JWT_REFRESH_EXPIRES_IN'),
        ),
      },
    );

    await this.redis.set(
      this.sessionKey(subjectId, kind),
      jti,
      this.sessionTtl(kind),
    );

    return {
      accessToken,
      refreshToken,
      expiresIn: this.parseExpiresInSeconds(accessExpiresIn),
    };
  }

  /**
   * Step 1 of refresh: verify the token's signature/expiry and that its `jti`
   * still matches the one Redis holds for this subject. Does NOT issue new
   * tokens yet — the caller needs to look up the subject's current role first
   * (the access token claim must reflect a fresh DB read, not the old token's
   * stale claim). Throws (and revokes the session) on reuse of an already-
   * rotated or logged-out refresh token.
   */
  async verifyRefreshToken(
    refreshToken: string,
    kind: SessionKind,
  ): Promise<{ subjectId: string }> {
    let payload: RefreshTokenPayload;
    try {
      payload = this.jwt.verify<RefreshTokenPayload>(refreshToken, {
        secret: this.config.getOrThrow<string>('JWT_REFRESH_SECRET'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired refresh token');
    }

    if (payload.type !== 'refresh') {
      throw new UnauthorizedException('Invalid token type');
    }

    const sessionKey = this.sessionKey(payload.sub, kind);
    const currentJti = await this.redis.get(sessionKey);

    if (!currentJti || currentJti !== payload.jti) {
      // Reuse of a rotated-out (or already-logged-out) refresh token — revoke the session.
      await this.redis.del(sessionKey);
      this.logger.warn('Refresh token reuse detected — session revoked', {
        subjectId: payload.sub,
      });
      throw new UnauthorizedException(
        'Refresh token has already been used or the session was revoked',
      );
    }

    return { subjectId: payload.sub };
  }

  async revokeSession(subjectId: string, kind: SessionKind): Promise<void> {
    await this.redis.del(this.sessionKey(subjectId, kind));
  }

  private parseExpiresInSeconds(expiresIn: string): number {
    const match = /^(\d+)([smhd])$/.exec(expiresIn);
    if (!match) return 900;
    const value = Number(match[1]);
    const unit = match[2];
    const multiplier = { s: 1, m: 60, h: 3600, d: 86400 }[unit] ?? 1;
    return value * multiplier;
  }
}
