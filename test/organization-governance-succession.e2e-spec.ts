import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request = require('supertest');
import type { AuthenticatedIdentity } from '../src/auth/auth.service';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../src/auth/guards/cookie-csrf.guard';
import { ApplicationEntitlementsService } from '../src/auth/application-entitlements.service';
import { OrganizationsController } from '../src/organizations/organizations.controller';
import { OrganizationsService } from '../src/organizations/organizations.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORGANIZATION_ID = '22222222-2222-4222-8222-222222222222';
const SUCCESSION_ID = '33333333-3333-4333-8333-333333333333';
const SUCCESSOR_ID = '44444444-4444-4444-8444-444444444444';

const identity: AuthenticatedIdentity = {
  id: USER_ID,
  fullName: 'Founding Owner',
  email: 'founding-owner@example.test',
  status: 'ACTIVE' as AuthenticatedIdentity['status'],
};

@Injectable()
class OrganizationGovernanceTestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedIdentity }>();
    if (req.headers.authorization !== 'Bearer governance-token') throw new UnauthorizedException();
    req.user = identity;
    return true;
  }
}

describe('Founding Owner governance succession HTTP integration (e2e)', () => {
  let app: INestApplication;
  const service = {
    getMyFoundingOwnerSuccession: jest.fn(),
    getFoundingOwnerSuccession: jest.fn(),
    initiateFoundingOwnerSuccession: jest.fn(),
    approveFoundingOwnerSuccession: jest.fn(),
    rejectFoundingOwnerSuccession: jest.fn(),
    acceptFoundingOwnerSuccession: jest.fn(),
    cancelFoundingOwnerSuccession: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OrganizationsController],
      providers: [
        { provide: OrganizationsService, useValue: service },
        { provide: ApplicationEntitlementsService, useValue: {} },
        { provide: ConfigService, useValue: { get: jest.fn() } },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(OrganizationGovernanceTestJwtGuard)
      .overrideGuard(CookieCsrfGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    for (const method of Object.values(service)) method.mockResolvedValue({ ok: true });
  });

  afterAll(async () => {
    await app.close();
  });

  const base = `/api/v1/organizations/${ORGANIZATION_ID}/governance/succession`;
  const auth = (call: request.Test) => call.set('Authorization', 'Bearer governance-token');

  it('requires authentication before reading a caller succession invitation', async () => {
    await request(app.getHttpServer()).get(`${base}/mine`).expect(401);
    expect(service.getMyFoundingOwnerSuccession).not.toHaveBeenCalled();
  });

  it('scopes the invitation lookup to the authenticated successor and organization', async () => {
    const response = await auth(request(app.getHttpServer()).get(`${base}/mine`)).expect(200);
    expect(response.body).toEqual({ ok: true });
    expect(service.getMyFoundingOwnerSuccession).toHaveBeenCalledWith(USER_ID, ORGANIZATION_ID);
  });

  it('forwards authenticated identity and requested successor when initiating succession', async () => {
    await auth(request(app.getHttpServer()).post(base).send({
      successorUserId: SUCCESSOR_ID,
      reason: 'Planned governance transition.',
    })).expect(201);
    expect(service.initiateFoundingOwnerSuccession).toHaveBeenCalledWith(
      USER_ID, ORGANIZATION_ID, SUCCESSOR_ID, 'Planned governance transition.',
    );
  });

  it('forwards the authenticated approver identity and reason', async () => {
    await auth(request(app.getHttpServer()).post(`${base}/${SUCCESSION_ID}/approve`).send({
      reason: 'Independent review completed.',
    })).expect(201);
    expect(service.approveFoundingOwnerSuccession).toHaveBeenCalledWith(
      USER_ID, ORGANIZATION_ID, SUCCESSION_ID, 'Independent review completed.',
    );
  });

  it('forwards the authenticated rejecting actor and reason', async () => {
    await auth(request(app.getHttpServer()).post(`${base}/${SUCCESSION_ID}/reject`).send({
      reason: 'Governance evidence was insufficient.',
    })).expect(201);
    expect(service.rejectFoundingOwnerSuccession).toHaveBeenCalledWith(
      USER_ID, ORGANIZATION_ID, SUCCESSION_ID, 'Governance evidence was insufficient.',
    );
  });

  it('forwards the authenticated successor identity for acceptance', async () => {
    await auth(request(app.getHttpServer()).post(`${base}/${SUCCESSION_ID}/accept`).send({})).expect(201);
    expect(service.acceptFoundingOwnerSuccession).toHaveBeenCalledWith(
      USER_ID, ORGANIZATION_ID, SUCCESSION_ID,
    );
  });

  it('forwards the authenticated outgoing owner and reason for cancellation', async () => {
    await auth(request(app.getHttpServer()).post(`${base}/${SUCCESSION_ID}/cancel`).send({
      reason: 'Transfer withdrawn before acceptance.',
    })).expect(201);
    expect(service.cancelFoundingOwnerSuccession).toHaveBeenCalledWith(
      USER_ID, ORGANIZATION_ID, SUCCESSION_ID, 'Transfer withdrawn before acceptance.',
    );
  });
});
