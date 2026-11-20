import { Injectable, UnauthorizedException } from '@nestjs/common';
import { PassportStrategy } from '@nestjs/passport';
import { Strategy } from 'passport-custom';
import { Request } from 'express';
import { AuthService } from '../auth.service';

export interface ApiKeyPayload {
  orgId: string;
  projectId?: string;
  scopes: string[];
  type: 'api_key';
}

@Injectable()
export class ApiKeyStrategy extends PassportStrategy(Strategy, 'api-key') {
  constructor(private authService: AuthService) {
    super();
  }

  async validate(req: Request): Promise<ApiKeyPayload> {
    const authHeader = req.headers.authorization;

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing or invalid API key');
    }

    const apiKey = authHeader.slice(7); // Remove 'Bearer '
    const validated = await this.authService.validateApiKey(apiKey);

    if (!validated) {
      throw new UnauthorizedException('Invalid or expired API key');
    }

    return {
      orgId: validated.orgId,
      projectId: validated.projectId,
      scopes: validated.scopes,
      type: 'api_key',
    };
  }
}