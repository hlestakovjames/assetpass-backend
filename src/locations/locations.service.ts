import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource, EntityManager } from 'typeorm';

export type LocationSelection = {
  countryCode?: unknown;
  countryName?: unknown;
  county?: unknown;
  city?: unknown;
};

export type ResolvedLocation = {
  countryCode: string;
  countryName: string;
  regionId: string | null;
  cityId: string | null;
  county: string | null;
  city: string | null;
};

@Injectable()
export class LocationsService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async resolveSelection(manager: EntityManager, input: LocationSelection): Promise<ResolvedLocation> {
    const countryCode = typeof input.countryCode === 'string' ? input.countryCode.trim().toUpperCase() : '';
    if (!/^[A-Z]{2}$/.test(countryCode)) {
      throw new BadRequestException('Choose a valid country.');
    }
    const suppliedCountryName = typeof input.countryName === 'string' ? input.countryName.trim() : '';
    const countryName = suppliedCountryName.slice(0, 160) || countryCode;
    const county = normalizeOptionalName(input.county, 'county or region');
    const city = normalizeOptionalName(input.city, 'city or town');

    await manager.query(
      `INSERT INTO countries (code, name, source)
       VALUES ($1, $2, 'registration_input')
       ON CONFLICT (code) DO UPDATE
       SET name = CASE WHEN countries.name = countries.code THEN EXCLUDED.name ELSE countries.name END,
           updated_at = NOW()`,
      [countryCode, countryName],
    );

    let regionId: string | null = null;
    if (county) {
      const rows = await manager.query(
        `INSERT INTO administrative_regions
           (country_code, name, normalized_name, region_type, source)
         VALUES ($1, $2, $3, $4, 'registration_input')
         ON CONFLICT (country_code, normalized_name)
         DO UPDATE SET updated_at = NOW()
         RETURNING id`,
        [countryCode, county, normalizeName(county), countryCode === 'KE' ? 'county' : 'administrative_region'],
      ) as Array<{ id: string }>;
      regionId = rows[0]?.id ?? null;
    }

    let cityId: string | null = null;
    if (city) {
      const normalizedCity = normalizeName(city);
      const inserted = await manager.query(
        `INSERT INTO cities
           (country_code, region_id, name, normalized_name, source)
         VALUES ($1, $2, $3, $4, 'registration_input')
         ON CONFLICT DO NOTHING
         RETURNING id`,
        [countryCode, regionId, city, normalizedCity],
      ) as Array<{ id: string }>;
      if (inserted[0]?.id) {
        cityId = inserted[0].id;
      } else {
        const existingCity = await manager.query(
          `SELECT id FROM cities
           WHERE country_code = $1
             AND region_id IS NOT DISTINCT FROM $2::uuid
             AND normalized_name = $3
           LIMIT 1`,
          [countryCode, regionId, normalizedCity],
        ) as Array<{ id: string }>;
        cityId = existingCity[0]?.id ?? null;
      }
    }

    return { countryCode, countryName, regionId, cityId, county, city };
  }

  async listCountries() {
    return this.dataSource.query(
      `SELECT code, name FROM countries WHERE is_verified = TRUE ORDER BY name ASC`,
    ) as Promise<Array<{ code: string; name: string }>>;
  }

  async listRegions(countryCodeInput: string) {
    const countryCode = normalizeCountryCode(countryCodeInput);
    return this.dataSource.query(
      `SELECT id, country_code AS "countryCode", name, region_type AS "regionType", is_verified AS "isVerified"
       FROM administrative_regions
       WHERE country_code = $1 AND is_verified = TRUE
       ORDER BY name ASC`,
      [countryCode],
    ) as Promise<Array<{ id: string; countryCode: string; name: string; regionType: string; isVerified: boolean }>>;
  }

  async listCities(regionId: string) {
    if (typeof regionId !== 'string' || !/^[0-9a-f-]{36}$/i.test(regionId)) {
      throw new BadRequestException('Choose a valid county or region.');
    }
    return this.dataSource.query(
      `SELECT id, region_id AS "regionId", name, is_verified AS "isVerified"
       FROM cities
       WHERE region_id = $1 AND is_verified = TRUE
       ORDER BY name ASC`,
      [regionId],
    ) as Promise<Array<{ id: string; regionId: string; name: string; isVerified: boolean }>>;
  }

  async listCitiesByCountry(countryCodeInput: string) {
    const countryCode = normalizeCountryCode(countryCodeInput);
    return this.dataSource.query(
      `SELECT id, region_id AS "regionId", name, is_verified AS "isVerified"
       FROM cities
       WHERE country_code = $1 AND region_id IS NULL AND is_verified = TRUE
       ORDER BY name ASC`,
      [countryCode],
    );
  }
}

function normalizeCountryCode(value: string): string {
  const code = typeof value === 'string' ? value.trim().toUpperCase() : '';
  if (!/^[A-Z]{2}$/.test(code)) throw new BadRequestException('Choose a valid country.');
  return code;
}

function normalizeOptionalName(value: unknown, label: string): string | null {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new BadRequestException(`Enter a valid ${label}.`);
  const name = value.trim().replace(/\s+/g, ' ');
  if (!name || name.length > 160) throw new BadRequestException(`Enter a valid ${label}.`);
  return name;
}

function normalizeName(value: string): string {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('en');
}
