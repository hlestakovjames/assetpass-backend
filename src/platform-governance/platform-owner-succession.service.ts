import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource, IsNull } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import {
  User,
  UserApprovalStatus,
  UserStatus,
} from '../identity/entities/user.entity';
import { PlatformGovernanceState } from './entities/platform-governance-state.entity';
import {
  PlatformOwnerSuccession,
  SuccessionStatus,
  SuccessionType,
} from './entities/platform-owner-succession.entity';
import { PlatformRole, PlatformRoleName } from './entities/platform-role.entity';

@Injectable()
export class PlatformOwnerSuccessionService {
  constructor(private readonly dataSource: DataSource) {}

  /**
   * A routine transfer can only be initiated by the current Global Administrator.
   * That action records the outgoing owner's authorization; it does not transfer
   * authority. The proposed successor must separately accept the invitation.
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

    return this.dataSource.transaction(async (manager) => {
      const state = await manager.getRepository(PlatformGovernanceState).findOne({
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
      if (!state?.bootstrapCompletedAt || !state.currentOwnerUserId) {
        throw new ConflictException('The platform has no established Global Administrator governance state.');
      }
      if (state.currentOwnerUserId !== actorUserId) {
        throw new ForbiddenException('Only the current Global Administrator can authorize routine succession.');
      }

      const activeRole = await manager.getRepository(PlatformRole).findOne({
        where: {
          userId: actorUserId,
          role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
          revokedAt: IsNull(),
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!activeRole) {
        throw new ConflictException('The current Global Administrator appointment is inconsistent with governance state.');
      }

      const successor = await manager.getRepository(User).findOne({
        where: {
          id: proposedSuccessorUserId,
          status: UserStatus.ACTIVE,
          approvalStatus: UserApprovalStatus.APPROVED,
          deactivatedAt: IsNull(),
        },
        select: { id: true, status: true, approvalStatus: true, deactivatedAt: true },
      });
      if (!successor) {
        throw new NotFoundException('The proposed successor must have an approved, active AssetPass account.');
      }

      const pending = await manager.getRepository(PlatformOwnerSuccession).findOne({
        where: [
          { status: SuccessionStatus.PENDING },
          { status: SuccessionStatus.APPROVED },
        ],
        lock: { mode: 'pessimistic_write' },
      });
      if (pending) {
        throw new ConflictException('A protected Global Administrator succession is already in progress.');
      }

      const now = new Date();
      const repository = manager.getRepository(PlatformOwnerSuccession);
      const succession = await repository.save(repository.create({
        successionType: SuccessionType.ROUTINE,
        status: SuccessionStatus.APPROVED,
        initiatedByUserId: actorUserId,
        outgoingOwnerUserId: actorUserId,
        proposedSuccessorUserId,
        approvedByUserId: actorUserId,
        governanceApprovalReference: null,
        reason: reason.trim(),
        approvedAt: now,
        acceptedAt: null,
        completedAt: null,
        rejectedAt: null,
        rejectionReason: null,
        cancelledAt: null,
        cancellationReason: null,
        verificationMetadata: {
          authorization: 'current_global_administrator_voluntary_transfer',
          successorAcceptanceRequired: true,
        },
      }));

      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'platform.global_administrator.succession.initiated',
        entityType: 'platform_owner_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: reason.trim(),
        metadata: {
          successionType: SuccessionType.ROUTINE,
          outgoingOwnerUserId: actorUserId,
          proposedSuccessorUserId,
          authorityTransferred: false,
        },
      });

      return succession;
    });
  }

  /**
   * The successor's authenticated acceptance is the final consent gate.
   * Role retirement, appointment, current-owner pointer and audit record commit
   * together. Founding Owner / Asset Manager status is deliberately untouched.
   */
  async acceptRoutineSuccession(actorUserId: string, successionId: string) {
    return this.dataSource.transaction(async (manager) => {
      const state = await manager.getRepository(PlatformGovernanceState).findOne({
        where: { id: 1 },
        lock: { mode: 'pessimistic_write' },
      });
      if (!state?.bootstrapCompletedAt || !state.currentOwnerUserId) {
        throw new ConflictException('The platform has no established Global Administrator governance state.');
      }

      const successionRepository = manager.getRepository(PlatformOwnerSuccession);
      const succession = await successionRepository.findOne({
        where: { id: successionId },
        lock: { mode: 'pessimistic_write' },
      });
      if (!succession) throw new NotFoundException('Protected succession invitation not found.');
      if (succession.proposedSuccessorUserId !== actorUserId) {
        throw new ForbiddenException('Only the named successor can accept this invitation.');
      }
      if (
        succession.successionType !== SuccessionType.ROUTINE ||
        succession.status !== SuccessionStatus.APPROVED ||
        succession.approvedByUserId !== succession.outgoingOwnerUserId ||
        succession.initiatedByUserId !== succession.outgoingOwnerUserId
      ) {
        throw new ConflictException('This routine succession is not fully authorized for successor acceptance.');
      }
      if (state.currentOwnerUserId !== succession.outgoingOwnerUserId) {
        throw new ConflictException('The outgoing Global Administrator is no longer current; this invitation cannot transfer authority.');
      }

      const successor = await manager.getRepository(User).findOne({
        where: {
          id: actorUserId,
          status: UserStatus.ACTIVE,
          approvalStatus: UserApprovalStatus.APPROVED,
          deactivatedAt: IsNull(),
        },
        select: { id: true, status: true, approvalStatus: true, deactivatedAt: true },
      });
      if (!successor) {
        throw new ForbiddenException('The successor account must remain approved and active at acceptance.');
      }

      const roles = manager.getRepository(PlatformRole);
      const outgoing = await roles.findOne({
        where: {
          userId: succession.outgoingOwnerUserId,
          role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
          revokedAt: IsNull(),
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (!outgoing) throw new ConflictException('The outgoing Global Administrator appointment is no longer active.');

      const alreadyGlobalAdministrator = await roles.findOne({
        where: {
          userId: actorUserId,
          role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
          revokedAt: IsNull(),
        },
        lock: { mode: 'pessimistic_write' },
      });
      if (alreadyGlobalAdministrator) {
        throw new ConflictException('The proposed successor already holds an active Global Administrator appointment.');
      }

      const now = new Date();
      outgoing.revokedAt = now;
      await roles.save(outgoing);
      const incoming = await roles.save(roles.create({
        userId: actorUserId,
        role: PlatformRoleName.GLOBAL_ADMINISTRATOR,
        assignedByUserId: succession.outgoingOwnerUserId,
        revokedAt: null,
        reason: `Protected routine succession ${succession.id}: ${succession.reason}`,
      }));

      state.currentOwnerUserId = actorUserId;
      await manager.getRepository(PlatformGovernanceState).save(state);

      succession.status = SuccessionStatus.COMPLETED;
      succession.acceptedAt = now;
      succession.completedAt = now;
      succession.verificationMetadata = {
        ...(succession.verificationMetadata ?? {}),
        successorAcceptance: 'authenticated_successor_action',
        acceptedByUserId: actorUserId,
        completedRoleAssignmentId: incoming.id,
      };
      await successionRepository.save(succession);

      await manager.getRepository(PlatformAuditLog).save({
        actorUserId,
        action: 'platform.global_administrator.succession.completed',
        entityType: 'platform_owner_succession',
        entityId: succession.id,
        outcome: 'success',
        reason: succession.reason,
        metadata: {
          successionType: SuccessionType.ROUTINE,
          outgoingOwnerUserId: succession.outgoingOwnerUserId,
          incomingOwnerUserId: actorUserId,
          authorizationActorUserId: succession.approvedByUserId,
          incomingRoleAssignmentId: incoming.id,
          authorityTransferred: true,
          assetManagerGranted: false,
        },
      });

      return {
        successionId: succession.id,
        status: succession.status,
        currentGlobalAdministratorUserId: actorUserId,
      };
    });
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
