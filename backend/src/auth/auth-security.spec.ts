import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { getJwtSecret } from './jwt-secret';
import { JwtStrategy } from './strategies/jwt.strategy';

const SECRET = 'unit-test-only-secret-0123456789abcdef';
const configWith = (secret?: string) =>
  ({ get: (key: string) => (key === 'JWT_SECRET' ? secret : undefined) }) as unknown as ConfigService;

describe('getJwtSecret', () => {
  it.each([
    ['missing', undefined],
    ['blank', ' '.repeat(40)],
    ['too short', 'short-secret'],
    ['the published example', 'your-super-secret-jwt-key-min-32-chars'],
    ['the old fallback', 'dev-secret-change-in-production'],
  ])('rejects a secret that is %s', (_label, value) => {
    expect(() => getJwtSecret(configWith(value))).toThrow('JWT_SECRET');
  });

  it('accepts a private secret', () => {
    expect(getJwtSecret(configWith(SECRET))).toBe(SECRET);
  });
});

describe('auth endpoints', () => {
  let app: INestApplication;
  const user = { id: 'u1', email: 'victim@example.com', isActive: true };
  const authService = {
    getUserFromToken: jest.fn().mockResolvedValue(user),
    createSession: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET })],
      controllers: [AuthController],
      providers: [
        JwtStrategy,
        { provide: AuthService, useValue: authService },
        { provide: ConfigService, useValue: configWith(SECRET) },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    await app.init();
  });

  afterAll(() => app.close());

  it('does not issue a session for a claimed OAuth identity', async () => {
    await request(app.getHttpServer())
      .post('/auth/oauth/callback')
      .send({ provider: 'github', providerId: 'attacker', email: user.email })
      .expect(404);
    expect(authService.createSession).not.toHaveBeenCalled();
  });

  it('rejects a token signed with the old public fallback secret', async () => {
    const forged = new JwtService({ secret: 'dev-secret-change-in-production' }).sign({ sub: user.id });
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${forged}`)
      .expect(401);
  });

  it('accepts a token signed with the configured secret', async () => {
    const token = new JwtService({ secret: SECRET }).sign({ sub: user.id });
    await request(app.getHttpServer())
      .get('/auth/me')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
  });
});
