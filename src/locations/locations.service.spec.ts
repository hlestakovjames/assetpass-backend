import { BadRequestException } from '@nestjs/common';
import { DataSource, EntityManager } from 'typeorm';
import { LocationsService } from './locations.service';

describe('LocationsService', () => {
  const service = new LocationsService({ query: jest.fn() } as unknown as DataSource);

  it('resolves country, region and city names to relational reference IDs', async () => {
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'region-id' }])
        .mockResolvedValueOnce([{ id: 'city-id' }]),
    };
    const result = await service.resolveSelection(manager as unknown as EntityManager, {
      countryCode: 'ke',
      countryName: 'Kenya',
      county: '  Nairobi  ',
      city: ' Nairobi ',
    });

    expect(result).toEqual({
      countryCode: 'KE',
      countryName: 'Kenya',
      regionId: 'region-id',
      cityId: 'city-id',
      county: 'Nairobi',
      city: 'Nairobi',
    });
    expect(manager.query).toHaveBeenCalledTimes(3);
    expect(manager.query.mock.calls[1][1]).toEqual(['KE', 'Nairobi', 'nairobi', 'county']);
    expect(manager.query.mock.calls[2][1]).toEqual(['KE', 'region-id', 'Nairobi', 'nairobi']);
  });

  it('supports non-Kenyan administrative regions and city names through the manual fallback', async () => {
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'california-region-id' }])
        .mockResolvedValueOnce([{ id: 'san-francisco-city-id' }]),
    };
    const result = await service.resolveSelection(manager as unknown as EntityManager, {
      countryCode: 'us',
      countryName: 'United States',
      county: 'California',
      city: 'San Francisco',
    });

    expect(result).toEqual({
      countryCode: 'US',
      countryName: 'United States',
      regionId: 'california-region-id',
      cityId: 'san-francisco-city-id',
      county: 'California',
      city: 'San Francisco',
    });
    expect(manager.query.mock.calls[1][1]).toEqual([
      'US', 'California', 'california', 'administrative_region',
    ]);
    expect(manager.query.mock.calls[2][1]).toEqual([
      'US', 'california-region-id', 'San Francisco', 'san francisco',
    ]);
  });

  it('reuses an existing city reference after a concurrent insert wins', async () => {
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'region-id' }])
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'existing-city-id' }]),
    };
    const result = await service.resolveSelection(manager as unknown as EntityManager, {
      countryCode: 'KE',
      countryName: 'Kenya',
      county: 'Nairobi',
      city: 'Nairobi',
    });
    expect(result.cityId).toBe('existing-city-id');
    expect(manager.query).toHaveBeenCalledTimes(4);
  });

  it('supports a city without a selected administrative region', async () => {
    const manager = {
      query: jest.fn()
        .mockResolvedValueOnce([])
        .mockResolvedValueOnce([{ id: 'city-id' }]),
    };
    const result = await service.resolveSelection(manager as unknown as EntityManager, {
      countryCode: 'KE',
      countryName: 'Kenya',
      city: 'Mombasa',
    });
    expect(result.regionId).toBeNull();
    expect(result.cityId).toBe('city-id');
    expect(manager.query.mock.calls[1][1]).toEqual(['KE', null, 'Mombasa', 'mombasa']);
  });

  it('rejects malformed country codes and invalid location names', async () => {
    const manager = { query: jest.fn() };
    await expect(service.resolveSelection(manager as unknown as EntityManager, {
      countryCode: 'KEN',
    })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.resolveSelection(manager as unknown as EntityManager, {
      countryCode: 'KE',
      county: 123,
    })).rejects.toThrow('Enter a valid county or region.');
    expect(manager.query).not.toHaveBeenCalled();
  });

  it('rejects invalid country codes in read endpoints', async () => {
    await expect(service.listRegions('KEN')).rejects.toBeInstanceOf(BadRequestException);
  });
});
