import { Controller, Get, Header, Param } from '@nestjs/common';
import { LocationsService } from './locations.service';

@Controller('locations')
export class LocationsController {
  constructor(private readonly locations: LocationsService) {}

  @Get('countries')
  @Header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
  listCountries() {
    return this.locations.listCountries();
  }

  @Get('countries/:countryCode/regions')
  @Header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
  listRegions(@Param('countryCode') countryCode: string) {
    return this.locations.listRegions(countryCode);
  }

  @Get('regions/:regionId/cities')
  @Header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
  listCities(@Param('regionId') regionId: string) {
    return this.locations.listCities(regionId);
  }

  @Get('countries/:countryCode/cities')
  @Header('Cache-Control', 'public, max-age=3600, stale-while-revalidate=86400')
  listCitiesByCountry(@Param('countryCode') countryCode: string) {
    return this.locations.listCitiesByCountry(countryCode);
  }
}
