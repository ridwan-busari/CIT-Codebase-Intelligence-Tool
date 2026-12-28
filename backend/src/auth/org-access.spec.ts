import { INestApplication } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule, JwtService } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { Test } from '@nestjs/testing';
import { drizzle } from 'drizzle-orm/node-postgres';
import request from 'supertest';
import * as schema from '../shared/db/schema';
import { AuthController } from './auth.controller';
import { AuthService } from './auth.service';
import { Permission } from './decorators';
import { JwtStrategy } from './strategies/jwt.strategy';

const SECRET = 'unit-test-only-secret-0123456789abcdef';
const USER_ID = 'user-1';
const config = {
  get: (key: string) => (key === 'JWT_SECRET' ? SECRET : undefined),
} as unknown as ConfigService;

describe('organization access', () => {
  let app: INestApplication;
  let token: string;
  // Role of USER_ID in each organization, as stored in the database.
  const memberships: Record<string, string> = { 'org-own': 'owner', 'org-viewer': 'viewer' };
  const getAuditLogs = jest.fn().mockResolvedValue([{ id: 'log-1' }]);

  // Runs the service's real queries, answering them from the data above.
  const query = jest.fn(async ({ text }: { text: string }, params: unknown[]) => {
    if (text.startsWith('select') && text.includes('from "organization_members"')) {
      const role = params.includes(USER_ID)
        ? Object.entries(memberships).find(([org]) => params.includes(org))?.[1]
        : undefined;
      return { rows: role ? [[role]] : [] };
    }
    // Nothing else is stored: writes are recorded by the mock and return no rows.
    return { rows: [] };
  });

  beforeAll(async () => {
    const db = drizzle({ query } as any, { schema });
    const moduleRef = await Test.createTestingModule({
      imports: [PassportModule, JwtModule.register({ secret: SECRET })],
      controllers: [AuthController],
      providers: [
        AuthService,
        JwtStrategy,
        { provide: ConfigService, useValue: config },
        { provide: 'AUTH_DB', useValue: { getDb: () => db, getAuditLogs } },
      ],
    }).compile();

    jest.spyOn(moduleRef.get(AuthService), 'getUserFromToken').mockResolvedValue({
      id: USER_ID,
      email: 'owner@example.com',
      isActive: true,
      provider: 'email',
      metadata: {},
    });
    // An owner of org-own: this passes RolesGuard whichever org is in the URL.
    token = new JwtService({ secret: SECRET }).sign({
      sub: USER_ID,
      orgId: 'org-own',
      orgRole: 'owner',
      permissions: [Permission.ORG_AUDIT_READ, Permission.ORG_MEMBERS_WRITE],
    });
    app = moduleRef.createNestApplication();
    await app.init();
  });

  beforeEach(() => {
    getAuditLogs.mockClear();
    query.mockClear();
  });
  afterAll(() => app.close());

  const get = (orgId: string) =>
    request(app.getHttpServer())
      .get(`/auth/organizations/${orgId}/audit-logs`)
      .set('Authorization', `Bearer ${token}`);

  it('returns logs for an organization the user owns', async () => {
    const res = await get('org-own').expect(200);
    expect(res.body.logs).toEqual([{ id: 'log-1' }]);
  });

  it.each([
    ['is not a member of', 'org-other'],
    ['is only a viewer in', 'org-viewer'],
  ])('refuses logs for an organization the user %s', async (_label, orgId) => {
    await get(orgId).expect(403);
    expect(getAuditLogs).not.toHaveBeenCalled();
  });

  it('only updates the name and settings of an organization', async () => {
    await request(app.getHttpServer())
      .patch('/auth/organizations/org-own')
      .set('Authorization', `Bearer ${token}`)
      .send({ name: 'Renamed', maxRepos: 9999, ssoEnabled: true });

    const update = query.mock.calls.map(([q]) => q.text).find((t) => t.startsWith('update "organizations"'));
    expect(update).toContain('"name" =');
    expect(update?.split(' where ')[0]).not.toMatch(/max_repos|sso_enabled/);
  });

  it('refuses to invite someone as owner', async () => {
    await request(app.getHttpServer())
      .post('/auth/organizations/org-own/members')
      .set('Authorization', `Bearer ${token}`)
      .send({ email: 'owner@example.com', role: 'owner' })
      .expect(400);
    expect(query.mock.calls.some(([q]) => q.text.startsWith('insert'))).toBe(false);
  });
});
