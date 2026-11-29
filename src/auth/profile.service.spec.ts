import { BadRequestException } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { ProfileService } from './profile.service';
import { User, UserApprovalStatus, UserStatus } from '../identity/entities/user.entity';
import { UserProfile } from '../identity/entities/user-profile.entity';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { LocationsService } from '../locations/locations.service';

describe('ProfileService', () => {
  const userId = '9fed3a07-5a17-4b94-8437-552edeebf5a6';
  let service: ProfileService;
  let user: Record<string, unknown>;
  let existing: Record<string, unknown>;
  let userRepo: { findOne: jest.Mock; save: jest.Mock };
  let profileRepo: { findOne: jest.Mock; create: jest.Mock; save: jest.Mock };
  let auditRepo: { save: jest.Mock };
  let dataSource: { transaction: jest.Mock };
  let locations: { resolveSelection: jest.Mock };

  beforeEach(() => {
    user = {
      id: userId,
      fullName: 'Test User',
      status: UserStatus.ACTIVE,
      approvalStatus: UserApprovalStatus.APPROVED,
      deactivatedAt: null,
    };
    existing = {
      userId,
      firstName: 'Test',
      middleName: null,
      lastName: 'User',
      phoneNumber: '+254712345678',
      alternativePhone: null,
      countryCode: 'KE',
      regionId: 'old-region-id',
      cityId: 'old-city-id',
      county: 'Nairobi',
      city: 'Nairobi',
      physicalAddress: null,
      postalAddress: null,
      occupation: null,
      preferredContactMethod: 'email',
      profilePhotoUrl: 'https://storage.example/profile.jpg',
    };
    userRepo = { findOne: jest.fn().mockResolvedValue(user), save: jest.fn().mockImplementation(async (value) => value) };
    profileRepo = {
      findOne: jest.fn().mockResolvedValue(existing),
      create: jest.fn().mockImplementation((value) => value),
      save: jest.fn().mockImplementation(async (value) => ({ ...value, profilePhotoUrl: existing.profilePhotoUrl, updatedAt: new Date('2026-11-29T00:00:00.000Z') })),
    };
    auditRepo = { save: jest.fn().mockImplementation(async (value) => value) };
    const manager = {
      getRepository: jest.fn((entity) => entity === User
        ? userRepo
        : entity === UserProfile ? profileRepo : auditRepo),
    };
    dataSource = { transaction: jest.fn((callback) => callback(manager)) };
    locations = { resolveSelection: jest.fn().mockResolvedValue({ countryCode: 'KE', countryName: 'Kenya', regionId: 'region-1', cityId: 'city-1', county: 'Nairobi', city: 'Nairobi' }) };
    service = new ProfileService(dataSource as unknown as DataSource, locations as unknown as LocationsService);
  });

  it('updates the authenticated profile, keeps protected fields and records changed field names only', async () => {
    const result = await service.updateProfile(userId, {
      firstName: '  Jane ',
      preferredContactMethod: 'phone',
    }, { sourceIp: '192.0.2.1', userAgent: 'test' });

    expect(result).toMatchObject({
      firstName: 'Jane',
      lastName: 'User',
      fullName: 'Jane User',
      profilePhotoUrl: 'https://storage.example/profile.jpg',
    });
    expect(userRepo.save).toHaveBeenCalledWith(expect.objectContaining({ fullName: 'Jane User' }));
    expect(auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      actorUserId: userId,
      action: 'user.profile.updated',
      metadata: { changedFields: ['firstName', 'preferredContactMethod', 'fullName'] },
    }));
    expect(JSON.stringify(auditRepo.save.mock.calls[0][0].metadata)).not.toContain('Jane');
  });

  it('rejects attempts to change email, account state or identity ownership', async () => {
    await expect(service.updateProfile(userId, { email: 'other@example.com' }))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(dataSource.transaction).not.toHaveBeenCalled();
  });

  it('requires a complete valid profile when no profile exists yet', async () => {
    profileRepo.findOne.mockResolvedValueOnce(null);
    await expect(service.updateProfile(userId, { firstName: 'Jane' }))
      .rejects.toThrow('Enter valid first and last names.');
  });

  it('normalizes phone numbers and country codes', async () => {
    const result = await service.updateProfile(userId, {
      phoneNumber: '+254 (712) 345-678',
      countryCode: 'ke',
    });
    expect(result.phoneNumber).toBe('+254712345678');
    expect(result.countryCode).toBe('KE');
  });

  it('rejects invalid phone numbers and preferred contact methods', async () => {
    await expect(service.updateProfile(userId, { phoneNumber: 'not-a-number' }))
      .rejects.toThrow('Enter a valid phoneNumber.');
    await expect(service.updateProfile(userId, { preferredContactMethod: 'sms' }))
      .rejects.toThrow('Choose email or phone');
  });

  it('resolves a selected country, region and city into stable reference identifiers', async () => {
    const result = await service.updateProfile(userId, {
      countryCode: 'KE',
      countryName: 'Kenya',
      county: 'Nairobi',
      city: 'Nairobi',
    });
    expect(locations.resolveSelection).toHaveBeenCalledWith(expect.any(Object), {
      countryCode: 'KE',
      countryName: 'Kenya',
      county: 'Nairobi',
      city: 'Nairobi',
    });
    expect(profileRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      regionId: 'region-1',
      cityId: 'city-1',
    }));
    expect(result).toMatchObject({ regionId: 'region-1', cityId: 'city-1' });
  });

  it('clears previous region and city IDs when the country changes without a new region or city', async () => {
    locations.resolveSelection.mockResolvedValueOnce({
      countryCode: 'US',
      countryName: 'United States',
      regionId: null,
      cityId: null,
      county: null,
      city: null,
    });

    const result = await service.updateProfile(userId, {
      countryCode: 'US',
      countryName: 'United States',
    });

    expect(profileRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      countryCode: 'US',
      regionId: null,
      cityId: null,
      county: null,
      city: null,
    }));
    expect(result).toMatchObject({ regionId: null, cityId: null });
  });

  it('replaces the region ID and clears the previous city ID when the region changes', async () => {
    locations.resolveSelection.mockResolvedValueOnce({
      countryCode: 'KE',
      countryName: 'Kenya',
      regionId: 'new-region-id',
      cityId: null,
      county: 'Mombasa',
      city: null,
    });

    const result = await service.updateProfile(userId, { county: 'Mombasa' });

    expect(profileRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      regionId: 'new-region-id',
      cityId: null,
      county: 'Mombasa',
      city: null,
    }));
    expect(result).toMatchObject({ regionId: 'new-region-id', cityId: null });
  });

  it('clears both relational IDs when the administrative region is removed', async () => {
    locations.resolveSelection.mockResolvedValueOnce({
      countryCode: 'KE',
      countryName: 'Kenya',
      regionId: null,
      cityId: null,
      county: null,
      city: null,
    });

    const result = await service.updateProfile(userId, { county: null });

    expect(profileRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      regionId: null,
      cityId: null,
      county: null,
      city: null,
    }));
    expect(result).toMatchObject({ regionId: null, cityId: null });
  });

  it('rejects an empty update', async () => {
    await expect(service.updateProfile(userId, {}))
      .rejects.toThrow('Provide at least one profile field');
  });
});
