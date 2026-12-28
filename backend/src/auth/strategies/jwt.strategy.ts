import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { ExtractJwt, Strategy } from 'passport-jwt';
import { ConfigService } from '@nestjs/config';
import { AuthService, AuthUser, TokenPayload } from '../auth.service';
import { getJwtSecret } from '../jwt-secret';

@Injectable()
export class JwtStrategy extends PassportStrategy(Strategy, 'jwt') {
  constructor(
    private authService: AuthService,
    config: ConfigService,
  ) {
    super({
      jwtFromRequest: ExtractJwt.fromExtractors([
        ExtractJwt.fromAuthHeaderAsBearerToken(),
        (req) => req?.cookies?.access_token,
        (req) => req?.query?.access_token,
      ]),
      ignoreExpiration: false,
      secretOrKey: getJwtSecret(config),
      passReqToCallback: true,
    });
  }

  async validate(req: any, payload: TokenPayload): Promise<TokenPayload & AuthUser> {
    // Verify user still exists and is active
    const user = await this.authService.getUserFromToken(
      req.headers.authorization?.replace('Bearer ', '') ||
        req.cookies?.access_token ||
        req.query?.access_token
    );

    if (!user) {
      throw new UnauthorizedException('User not found or inactive');
    }

    // Passport sets request.user to this value, so it needs both the user
    // (id, email) and the token claims (orgId, orgRole, permissions).
    return {
      ...payload,
      ...user,
      permissions: payload.permissions || [],
    };
  }
}