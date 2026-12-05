import {
  CanActivate,
  ExecutionContext,
  INestApplication,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Test } from '@nestjs/testing';
import type { Request } from 'express';
import request = require('supertest');
import type { AuthenticatedIdentity } from '../src/auth/auth.service';
import { JwtAuthGuard } from '../src/auth/guards/jwt-auth.guard';
import { CookieCsrfGuard } from '../src/auth/guards/cookie-csrf.guard';
import { OrganizationAssetsController } from '../src/assets/organization-assets.controller';
import { AssetsService } from '../src/assets/assets.service';
import { AssetSaleDelegationsService } from '../src/assets/asset-sale-delegations.service';

const USER_ID = '11111111-1111-4111-8111-111111111111';
const ORGANIZATION_ID = '22222222-2222-4222-8222-222222222222';
const ASSET_ID = '33333333-3333-4333-8333-333333333333';

const identity: AuthenticatedIdentity = {
  id: USER_ID,
  fullName: 'Department Manager',
  email: 'department-manager@example.test',
  status: 'ACTIVE' as AuthenticatedIdentity['status'],
};

@Injectable()
class OrganizationAssetsTestJwtGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const req = context.switchToHttp().getRequest<Request & { user?: AuthenticatedIdentity }>();
    if (req.headers.authorization !== 'Bearer department-token') throw new UnauthorizedException();
    req.user = identity;
    return true;
  }
}

describe('Organization asset inventory HTTP integration (e2e)', () => {
  let app: INestApplication;
  const assetsService = {
    listOrganizationAssets: jest.fn(),
    getOrganizationAsset: jest.fn(),
    updateOrganizationAsset: jest.fn(),
  };

  beforeAll(async () => {
    const moduleRef = await Test.createTestingModule({
      controllers: [OrganizationAssetsController],
      providers: [
        { provide: AssetsService, useValue: assetsService },
        { provide: AssetSaleDelegationsService, useValue: {} },
      ],
    })
      .overrideGuard(JwtAuthGuard)
      .useClass(OrganizationAssetsTestJwtGuard)
      .overrideGuard(CookieCsrfGuard)
      .useValue({ canActivate: () => true })
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('api/v1');
    await app.init();
  });

  beforeEach(() => {
    jest.clearAllMocks();
    assetsService.listOrganizationAssets.mockResolvedValue([{ id: ASSET_ID, name: 'Department laptop' }]);
    assetsService.getOrganizationAsset.mockResolvedValue({ id: ASSET_ID, name: 'Department laptop' });
    assetsService.updateOrganizationAsset.mockResolvedValue({ id: ASSET_ID, name: 'Updated laptop' });
  });

  afterAll(async () => {
    await app.close();
  });

  it('requires authentication before listing organization inventory', async () => {
    await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/assets`)
      .expect(401);
    expect(assetsService.listOrganizationAssets).not.toHaveBeenCalled();
  });

  it('passes the authenticated identity and organization to the scoped inventory list service', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/assets`)
      .set('Authorization', 'Bearer department-token')
      .expect(200);

    expect(response.body).toEqual([{ id: ASSET_ID, name: 'Department laptop' }]);
    expect(assetsService.listOrganizationAssets).toHaveBeenCalledWith(USER_ID, ORGANIZATION_ID);
  });

  it('requires authentication before updating organization asset details', async () => {
    await request(app.getHttpServer()).patch(`/api/v1/organizations/${ORGANIZATION_ID}/assets/${ASSET_ID}`).send({ name: 'Updated laptop' }).expect(401);
    expect(assetsService.updateOrganizationAsset).not.toHaveBeenCalled();
  });

  it('passes authenticated identity and the asset update to the scoped service', async () => {
    const response = await request(app.getHttpServer())
      .patch(`/api/v1/organizations/${ORGANIZATION_ID}/assets/${ASSET_ID}`)
      .set('Authorization', 'Bearer department-token')
      .set('X-CSRF-Token', 'test-csrf')
      .send({ name: 'Updated laptop' }).expect(200);
    expect(response.body).toEqual({ id: ASSET_ID, name: 'Updated laptop' });
    expect(assetsService.updateOrganizationAsset).toHaveBeenCalledWith(USER_ID, ORGANIZATION_ID, ASSET_ID, { name: 'Updated laptop' });
  });

  it('passes the authenticated identity, organization and asset ID to the scoped detail service', async () => {
    const response = await request(app.getHttpServer())
      .get(`/api/v1/organizations/${ORGANIZATION_ID}/assets/${ASSET_ID}`)
      .set('Authorization', 'Bearer department-token')
      .expect(200);

    expect(response.body).toEqual({ id: ASSET_ID, name: 'Department laptop' });
    expect(assetsService.getOrganizationAsset).toHaveBeenCalledWith(USER_ID, ORGANIZATION_ID, ASSET_ID);
  });
});
