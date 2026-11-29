import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User, UserStatus, UserApprovalStatus } from '../identity/entities/user.entity';
import { UserProfile } from '../identity/entities/user-profile.entity';
import { LocationsService } from '../locations/locations.service';

const EDITABLE_FIELDS = new Set([
  'firstName',
  'middleName',
  'lastName',
  'phoneNumber',
  'alternativePhone',
  'countryCode',
  'countryName',
  'county',
  'city',
  'physicalAddress',
  'postalAddress',
  'occupation',
  'preferredContactMethod',
]);

type ProfileValues = {
  firstName: string;
  middleName: string | null;
  lastName: string;
  phoneNumber: string;
  alternativePhone: string | null;
  countryCode: string;
  county: string | null;
  city: string | null;
  physicalAddress: string | null;
  postalAddress: string | null;
  occupation: string | null;
  preferredContactMethod: 'email' | 'phone';
};

@Injectable()
export class ProfileService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly locations: LocationsService,
  ) {}

  async updateProfile(
    userId: string,
    input: unknown,
    metadata: { sourceIp?: string | null; userAgent?: string | null } = {},
  ) {
    if (!input || typeof input !== 'object' || Array.isArray(input)) {
      throw new BadRequestException('Profile details are required.');
    }
    const updates = input as Record<string, unknown>;
    const unknownFields = Object.keys(updates).filter((key) => !EDITABLE_FIELDS.has(key));
    if (unknownFields.length) {
      throw new BadRequestException('The profile contains fields that cannot be changed here.');
    }
    if (!Object.keys(updates).length) {
      throw new BadRequestException('Provide at least one profile field to update.');
    }

    return this.dataSource.transaction(async (manager) => {
      const user = await manager.getRepository(User).findOne({
        where: { id: userId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!user || user.status !== UserStatus.ACTIVE ||
          user.approvalStatus !== UserApprovalStatus.APPROVED || user.deactivatedAt) {
        throw new NotFoundException('The active account profile could not be found.');
      }

      const repository = manager.getRepository(UserProfile);
      const existing = await repository.findOne({
        where: { userId },
        lock: { mode: 'pessimistic_write' },
      });
      const mergedSource: Record<string, unknown> = { ...existing, ...updates };
      if (updates.countryCode !== undefined && updates.countryCode !== existing?.countryCode) {
        if (updates.county === undefined) mergedSource.county = null;
        if (updates.city === undefined) mergedSource.city = null;
      } else if (updates.county !== undefined && updates.county !== existing?.county && updates.city === undefined) {
        mergedSource.city = null;
      }
      const merged = normalizeProfile(mergedSource);
      validateProfile(merged);
      const locationChanged = ['countryCode', 'countryName', 'county', 'city'].some((key) =>
        Object.prototype.hasOwnProperty.call(updates, key),
      );
      const location = locationChanged
        ? await this.locations.resolveSelection(manager, {
            countryCode: merged.countryCode,
            countryName: updates.countryName,
            county: merged.county,
            city: merged.city,
          })
        : null;

      const previousFullName = user.fullName;
      const nextFullName = [merged.firstName, merged.middleName, merged.lastName]
        .filter(Boolean).join(' ');
      const changedFields = Object.keys(updates).filter((key) => {
        const field = key as keyof ProfileValues;
        return key !== 'countryName' && existing?.[field] !== merged[field];
      });
      if (previousFullName !== nextFullName) changedFields.push('fullName');

      const profile = repository.create({
        ...merged,
        userId,
        // A resolved null is intentional when a country/region selection is cleared.
        // Do not fall back to identifiers belonging to the previous location.
        regionId: location ? location.regionId : existing?.regionId ?? null,
        cityId: location ? location.cityId : existing?.cityId ?? null,
        profilePhotoUrl: existing?.profilePhotoUrl ?? null,
      });
      await repository.save(profile);
      if (previousFullName !== nextFullName) {
        user.fullName = nextFullName;
        await manager.getRepository(User).save(user);
      }

      await manager.getRepository(PlatformAuditLog).save({
        actorUserId: userId,
        action: 'user.profile.updated',
        entityType: 'user_profile',
        entityId: userId,
        outcome: 'success',
        reason: null,
        sourceIp: metadata.sourceIp ?? null,
        userAgent: metadata.userAgent ?? null,
        metadata: { changedFields: [...new Set(changedFields)] },
      });

      return {
        firstName: profile.firstName,
        middleName: profile.middleName,
        lastName: profile.lastName,
        phoneNumber: profile.phoneNumber,
        alternativePhone: profile.alternativePhone,
        countryCode: profile.countryCode,
        regionId: profile.regionId,
        cityId: profile.cityId,
        county: profile.county,
        city: profile.city,
        physicalAddress: profile.physicalAddress,
        postalAddress: profile.postalAddress,
        occupation: profile.occupation,
        preferredContactMethod: profile.preferredContactMethod,
        profilePhotoUrl: profile.profilePhotoUrl,
        updatedAt: profile.updatedAt,
        fullName: nextFullName,
      };
    });
  }
}

function normalizeProfile(source: Record<string, unknown>): ProfileValues {
  const text = (key: string, max: number, required = false): string | null => {
    const raw = source[key];
    if (raw === undefined) return null;
    if (raw === null || raw === '') return required ? '' : null;
    if (typeof raw !== 'string') {
      throw new BadRequestException(`Enter a valid ${key}.`);
    }
    const value = raw.trim();
    if (value.length > max || (required && !value)) {
      throw new BadRequestException(`Enter a valid ${key}.`);
    }
    return value || null;
  };

  const phone = (key: string, required: boolean): string | null => {
    const value = text(key, 40, required);
    if (!value) return null;
    const normalized = value.replace(/[\s()-]/g, '');
    if (!/^\+?[0-9]{9,15}$/.test(normalized)) {
      throw new BadRequestException(`Enter a valid ${key}.`);
    }
    return normalized;
  };

  const contact = source.preferredContactMethod === undefined
    ? 'email'
    : source.preferredContactMethod;
  if (contact !== 'email' && contact !== 'phone') {
    throw new BadRequestException('Choose email or phone as the preferred contact method.');
  }
  const country = source.countryCode === undefined ? 'KE' : source.countryCode;
  if (typeof country !== 'string' || !/^[A-Za-z]{2}$/.test(country.trim())) {
    throw new BadRequestException('Enter a valid two-letter country code.');
  }

  return {
    firstName: text('firstName', 100, true) ?? '',
    middleName: text('middleName', 100),
    lastName: text('lastName', 100, true) ?? '',
    phoneNumber: phone('phoneNumber', true) ?? '',
    alternativePhone: phone('alternativePhone', false),
    countryCode: country.trim().toUpperCase(),
    county: text('county', 160),
    city: text('city', 160),
    physicalAddress: text('physicalAddress', 2000),
    postalAddress: text('postalAddress', 200),
    occupation: text('occupation', 160),
    preferredContactMethod: contact,
  };
}

function validateProfile(profile: ProfileValues): void {
  const fullName = [profile.firstName, profile.middleName, profile.lastName]
    .filter(Boolean).join(' ');
  if (!profile.firstName || !profile.lastName || fullName.length > 200) {
    throw new BadRequestException('Enter valid first and last names. The full name must not exceed 200 characters.');
  }
  if (!profile.phoneNumber) {
    throw new BadRequestException('A valid primary phone number is required.');
  }
  // Primary and alternative phone numbers are intentionally not required to be unique.
}
