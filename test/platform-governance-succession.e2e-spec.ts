import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  INestApplication,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import cookieParser = require('cookie-parser');
import type { Request } from 'express';
import request = require('supertest');

import type { AuthenticatedIdentity } from '../src/auth/auth.service';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../src/auth/guards/cookie-csrf.guard';
import { PlatformOwnerSuccessionController } from '../src/platform-governance/platform-owner-succession.controller';
import { PlatformOwnerSuccessionService } from '../src/platform-governance/platform-owner-succession.service';

const ORIGIN = 'http://localhost:3000';
const UNTRUSTED_ORIGIN = 'https://attacker.example';
const CSRF = 'a'.repeat(43);
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const SUCCESSOR_ID = '22222222-2222-4222-8222-222222222222';
const SUCCESSION_ID = '33333333-3333-4333-8333-333333333333';

const ownerIdentity: AuthenticatedIdentity = {
  id: OWNER_ID,
  fullName: 'Current Global Administrator',
  email: 'current-owner@example.test',
  status: 'ACTIVE' as AuthenticatedIdentity['status'],
};
const successorIdentity: AuthenticatedIdentity = {
  id: SUCCESSOR_ID,
  fullName: 'Proposed Successor',
  email: 'successor@example.test',
  status: 'ACTIVE' as AuthenticatedIdentity['status'],
};

@Injectable()
class SuccessionTestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedIdentity }>();
    const token = req.headers.authorization;
    if (token !== 'Bearer owner-token' && token !== 'Bearer successor-token') {
      throw new UnauthorizedException();
    }
    req.user = token === 'Bearer owner-token' ? ownerIdentity : successorIdentity;
    return true;
  }
}

describe('Protected Global Administrator succession HTTP integration (e2e)', () => {
  let app: INestApplication;

  const successionService = {
    getMyPendingInvitations: jest.fn(),
    initiateRoutineSuccession: jest.fn(),
    acceptRoutineSuccession: jest.fn(),
  };

  const configService = {
    get: jest.fn((key: string) => ({
      NODE_ENV: 'test',
      APP_ORIGIN: ORIGIN,
      TRUSTED_ORIGINS: ORIGIN,
    })[key]),
    getOrThrow: jest.fn((key: string) => {
      if (key === 'APP_ORIGIN') return ORIGIN;
      throw new Error(`Missing test configuration: ${key}`);
    }),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [PlatformOwnerSuccessionController],
      providers: [
        { provide: ConfigService, useValue: configService },
        { provide: PlatformOwnerSuccessionService, useValue: successionService },
        CookieCsrfGuard,
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(SuccessionTestJwtGuard)
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    app.use(cookieParser());
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    successionService.getMyPendingInvitations.mockResolvedValue([{
      id: SUCCESSION_ID,
      successionType: 'routine',
      status: 'approved',
      proposedSuccessorUserId: SUCCESSOR_ID,
      acceptedAt: null,
    }]);
    successionService.initiateRoutineSuccession.mockResolvedValue({
      id: SUCCESSION_ID,
      status: 'approved',
      proposedSuccessorUserId: SUCCESSOR_ID,
    });
    successionService.acceptRoutineSuccession.mockResolvedValue({
      successionId: SUCCESSION_ID,
      status: 'completed',
      currentGlobalAdministratorUserId: SUCCESSOR_ID,
    });
  });

  afterAll(async () => {
    await app.close();
  });

  it('requires authentication before exposing succession invitations', async () => {
    await request(app.getHttpServer())
      .get('/api/v1/platform/governance/succession/invitations')
      .expect(401);
    expect(successionService.getMyPendingInvitations).not.toHaveBeenCalled();
  });

  it('returns invitations only for the authenticated successor identity', async () => {
    const response = await request(app.getHttpServer())
      .get('/api/v1/platform/governance/succession/invitations')
      .set('Authorization', 'Bearer successor-token')
      .expect(200);

    expect(response.body).toHaveLength(1);
    expect(successionService.getMyPendingInvitations).toHaveBeenCalledWith(SUCCESSOR_ID);
  });

  it('allows only authenticated current-owner identity to request the routine initiation service', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/platform/governance/succession/routine')
      .set('Authorization', 'Bearer owner-token')
      .set('Origin', ORIGIN)
      .set('Cookie', `assetpass_csrf=${CSRF}`)
      .set('X-CSRF-Token', CSRF)
      .send({ proposedSuccessorUserId: SUCCESSOR_ID, reason: 'Planned and authorized transition.' })
      .expect(201);

    expect(successionService.initiateRoutineSuccession).toHaveBeenCalledWith(
      OWNER_ID,
      SUCCESSOR_ID,
      'Planned and authorized transition.',
    );
  });

  it('requires a matching CSRF cookie and header before initiating succession', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/platform/governance/succession/routine')
      .set('Authorization', 'Bearer owner-token')
      .set('Origin', ORIGIN)
      .send({ proposedSuccessorUserId: SUCCESSOR_ID, reason: 'Planned and authorized transition.' })
      .expect(403);

    expect(successionService.initiateRoutineSuccession).not.toHaveBeenCalled();
  });

  it('rejects an untrusted browser origin before succession initiation', async () => {
    await request(app.getHttpServer())
      .post('/api/v1/platform/governance/succession/routine')
      .set('Authorization', 'Bearer owner-token')
      .set('Origin', UNTRUSTED_ORIGIN)
      .set('Cookie', `assetpass_csrf=${CSRF}`)
      .set('X-CSRF-Token', CSRF)
      .send({ proposedSuccessorUserId: SUCCESSOR_ID, reason: 'Planned and authorized transition.' })
      .expect(403);

    expect(successionService.initiateRoutineSuccession).not.toHaveBeenCalled();
  });

  it('requires the successor authenticated identity and CSRF protection for acceptance', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/platform/governance/succession/${SUCCESSION_ID}/accept`)
      .set('Authorization', 'Bearer successor-token')
      .set('Origin', ORIGIN)
      .set('Cookie', `assetpass_csrf=${CSRF}`)
      .set('X-CSRF-Token', CSRF)
      .expect(201);

    expect(successionService.acceptRoutineSuccession).toHaveBeenCalledWith(
      SUCCESSOR_ID,
      SUCCESSION_ID,
    );
  });

  it('rejects outgoing-owner acceptance when the protected service denies the wrong actor', async () => {
    successionService.acceptRoutineSuccession.mockRejectedValue(
      new ForbiddenException('Only the named successor can accept this invitation.'),
    );

    await request(app.getHttpServer())
      .post(`/api/v1/platform/governance/succession/${SUCCESSION_ID}/accept`)
      .set('Authorization', 'Bearer owner-token')
      .set('Origin', ORIGIN)
      .set('Cookie', `assetpass_csrf=${CSRF}`)
      .set('X-CSRF-Token', CSRF)
      .expect(403);

    expect(successionService.acceptRoutineSuccession).toHaveBeenCalledWith(
      OWNER_ID,
      SUCCESSION_ID,
    );
  });

  it('rejects acceptance when CSRF header and cookie do not match', async () => {
    await request(app.getHttpServer())
      .post(`/api/v1/platform/governance/succession/${SUCCESSION_ID}/accept`)
      .set('Authorization', 'Bearer successor-token')
      .set('Origin', ORIGIN)
      .set('Cookie', `assetpass_csrf=${CSRF}`)
      .set('X-CSRF-Token', 'b'.repeat(43))
      .expect(403);

    expect(successionService.acceptRoutineSuccession).not.toHaveBeenCalled();
  });
});
