import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import {
  PlatformOwnerSuccession,
  SuccessionStatus,
  SuccessionType,
} from './entities/platform-owner-succession.entity';
import { PlatformSuccessionExecutor } from './platform-succession-executor';

@Injectable()
export class PlatformOwnerSuccessionService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly executor: PlatformSuccessionExecutor,
  ) {}

  /**
   * The runtime database principal cannot write protected governance tables.
   * This service delegates the state transition to a narrow SECURITY DEFINER
   * operation using the separately credentialed succession executor.
   */
  async initiateRoutineSuccession(
    actorUserId: string,
    proposedSuccessorUserId: string,
    reason: string,
  ) {
    this.assertReason(reason);
    if (!proposedSuccessorUserId || proposedSuccessorUserId === actorUserId) {
      throw new BadRequestException('A different successor account is required.');
    }

    try {
      return await this.executor.initiateRoutine(
        actorUserId,
        proposedSuccessorUserId,
        reason.trim(),
      );
    } catch (error) {
      throw mapSuccessionDatabaseError(error);
    }
  }

  /**
   * The database operation locks and revalidates the active owner, approved
   * succession case and named successor before atomically changing authority.
   */
  async acceptRoutineSuccession(actorUserId: string, successionId: string) {
    if (!successionId) throw new BadRequestException('A succession identifier is required.');
    try {
      return await this.executor.acceptRoutine(actorUserId, successionId);
    } catch (error) {
      throw mapSuccessionDatabaseError(error);
    }
  }

  async getMyPendingInvitations(actorUserId: string) {
    return this.dataSource.getRepository(PlatformOwnerSuccession).find({
      where: {
        proposedSuccessorUserId: actorUserId,
        successionType: SuccessionType.ROUTINE,
        status: SuccessionStatus.APPROVED,
        acceptedAt: IsNull(),
      },
      order: { initiatedAt: 'DESC' },
    });
  }

  private assertReason(reason: string): void {
    if (typeof reason !== 'string' || reason.trim().length < 5 || reason.trim().length > 2000) {
      throw new BadRequestException('A succession reason of 5 to 2000 characters is required.');
    }
  }
}

function mapSuccessionDatabaseError(error: unknown): Error {
  const databaseError = error as { code?: string; message?: string };
  const message = databaseError?.message || 'Protected succession could not be completed.';
  switch (databaseError?.code) {
    case '42501':
      return new ForbiddenException(message);
    case 'P0002':
      return new NotFoundException(message);
    case '22023':
      return new BadRequestException(message);
    case '23505':
    case '55000':
    case 'P0001':
      return new ConflictException(message);
    default:
      return error instanceof Error ? error : new Error(message);
  }
}
