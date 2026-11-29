import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PlatformGovernanceState } from './entities/platform-governance-state.entity';
import { PlatformOwnerSuccession } from './entities/platform-owner-succession.entity';
import { PlatformRole } from './entities/platform-role.entity';
import { PlatformOwnerSuccessionService } from './platform-owner-succession.service';
import { PlatformSuccessionExecutor } from './platform-succession-executor';
import { PlatformOwnerSuccessionController } from './platform-owner-succession.controller';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      PlatformGovernanceState,
      PlatformOwnerSuccession,
      PlatformRole,
    ]),
  ],
  controllers: [PlatformOwnerSuccessionController],
  providers: [
    {
      provide: PlatformSuccessionExecutor,
      inject: [ConfigService],
      useFactory: (config: ConfigService) => new PlatformSuccessionExecutor(
        config.getOrThrow<string>('SUCCESSION_DATABASE_URL'),
        config.get<boolean>('DB_SSL')
          ? { rejectUnauthorized: config.get<boolean>('DB_SSL_REJECT_UNAUTHORIZED', true) }
          : false,
      ),
    },
    PlatformOwnerSuccessionService,
  ],
  exports: [TypeOrmModule, PlatformOwnerSuccessionService],
})
export class PlatformGovernanceModule {}
