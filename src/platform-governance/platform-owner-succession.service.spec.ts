import { DataSource, EntityManager } from 'typeorm';
import { PlatformAuditLog } from '../audit/entities/platform-audit-log.entity';
import { User } from '../identity/entities/user.entity';
import { PlatformGovernanceState } from './entities/platform-governance-state.entity';
import { PlatformOwnerSuccession, SuccessionStatus, SuccessionType } from './entities/platform-owner-succession.entity';
import { PlatformRole, PlatformRoleName } from './entities/platform-role.entity';
import { PlatformOwnerSuccessionService } from './platform-owner-succession.service';

describe('PlatformOwnerSuccessionService', () => {
  const currentId = '10000000-0000-4000-8000-000000000001';
  const successorId = '10000000-0000-4000-8000-000000000002';
  const successionId = '20000000-0000-4000-8000-000000000001';

  function setup() {
    const state = { id: 1, bootstrapCompletedAt: new Date(), initialOwnerUserId: currentId, currentOwnerUserId: currentId };
    const succession = {
      id: successionId, successionType: SuccessionType.ROUTINE, status: SuccessionStatus.APPROVED,
      initiatedByUserId: currentId, outgoingOwnerUserId: currentId, proposedSuccessorUserId: successorId,
      approvedByUserId: currentId, reason: 'Planned protected transfer', acceptedAt: null, completedAt: null,
      verificationMetadata: { authorization: 'current_global_administrator_voluntary_transfer' },
    };
    const outgoing = { id: 'role-old', userId: currentId, role: PlatformRoleName.GLOBAL_ADMINISTRATOR, revokedAt: null };
    const incoming = { id: 'role-new', userId: successorId, role: PlatformRoleName.GLOBAL_ADMINISTRATOR };
    const stateRepo = { findOne: jest.fn().mockResolvedValue(state), save: jest.fn(async (v) => v) };
    const successionRepo = { findOne: jest.fn().mockResolvedValue(succession), create: jest.fn((v) => v), save: jest.fn(async (v) => v), find: jest.fn().mockResolvedValue([succession]) };
    const roleRepo = { findOne: jest.fn().mockImplementation(async (options) => {
      if (options.where.userId === currentId) return outgoing;
      if (options.where.userId === successorId) return null;
      return null;
    }), create: jest.fn((v) => v), save: jest.fn().mockImplementation(async (v) => v === outgoing ? v : incoming) };
    const userRepo = { findOne: jest.fn().mockResolvedValue({ id: successorId, status: 'active', approvalStatus: 'approved', deactivatedAt: null }) };
    const auditRepo = { save: jest.fn(async (v) => v) };
    const repos = new Map<unknown, unknown>([
      [PlatformGovernanceState, stateRepo], [PlatformOwnerSuccession, successionRepo],
      [PlatformRole, roleRepo], [User, userRepo], [PlatformAuditLog, auditRepo],
    ]);
    const manager = { getRepository: jest.fn((entity: unknown) => repos.get(entity)) };
    const dataSource = {
      transaction: jest.fn(async (callback: (m: EntityManager) => unknown) => callback(manager as unknown as EntityManager)),
      getRepository: jest.fn(() => successionRepo),
    };
    return { service: new PlatformOwnerSuccessionService(dataSource as unknown as DataSource), state, succession, outgoing, incoming, stateRepo, successionRepo, roleRepo, userRepo, auditRepo, manager };
  }

  it('records routine succession only when initiated by the current Global Administrator', async () => {
    const ctx = setup();
    ctx.successionRepo.findOne.mockResolvedValueOnce(null);

    const result = await ctx.service.initiateRoutineSuccession(
      currentId,
      successorId,
      'Planned voluntary transition.',
    );

    expect(result).toMatchObject({
      successionType: SuccessionType.ROUTINE,
      status: SuccessionStatus.APPROVED,
      initiatedByUserId: currentId,
      outgoingOwnerUserId: currentId,
      proposedSuccessorUserId: successorId,
      approvedByUserId: currentId,
      reason: 'Planned voluntary transition.',
    });
    expect(ctx.auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'platform.global_administrator.succession.initiated',
      metadata: expect.objectContaining({
        authorityTransferred: false,
        outgoingOwnerUserId: currentId,
        proposedSuccessorUserId: successorId,
      }),
    }));
    expect(ctx.state.currentOwnerUserId).toBe(currentId);
    expect(ctx.roleRepo.save).not.toHaveBeenCalled();
  });

  it('rejects routine initiation by any account other than the current Global Administrator', async () => {
    const ctx = setup();
    await expect(ctx.service.initiateRoutineSuccession(
      successorId,
      currentId,
      'Attempted unauthorized transition.',
    )).rejects.toThrow('Only the current Global Administrator can authorize routine succession.');
    expect(ctx.successionRepo.save).not.toHaveBeenCalled();
    expect(ctx.roleRepo.save).not.toHaveBeenCalled();
  });

  it('rejects routine initiation when the current-owner pointer has no active Global Administrator role', async () => {
    const ctx = setup();
    ctx.roleRepo.findOne.mockResolvedValueOnce(null);
    await expect(ctx.service.initiateRoutineSuccession(
      currentId,
      successorId,
      'Planned voluntary transition.',
    )).rejects.toThrow('The current Global Administrator appointment is inconsistent with governance state.');
    expect(ctx.successionRepo.save).not.toHaveBeenCalled();
  });

  it('rejects routine initiation when another protected succession is already pending', async () => {
    const ctx = setup();
    await expect(ctx.service.initiateRoutineSuccession(
      currentId,
      successorId,
      'Planned voluntary transition.',
    )).rejects.toThrow('A protected Global Administrator succession is already in progress.');
    expect(ctx.successionRepo.save).not.toHaveBeenCalled();
  });

  it('rejects invalid or same-account successor nominations before opening a case', async () => {
    const ctx = setup();
    await expect(ctx.service.initiateRoutineSuccession(
      currentId,
      currentId,
      'Planned voluntary transition.',
    )).rejects.toThrow('A different successor account is required.');
    await expect(ctx.service.initiateRoutineSuccession(
      currentId,
      successorId,
      'no',
    )).rejects.toThrow('A succession reason of 5 to 2000 characters is required.');
    expect(ctx.successionRepo.save).not.toHaveBeenCalled();
  });

  it('completes an authorized transfer only after the proposed successor accepts', async () => {
    const ctx = setup();
    const result = await ctx.service.acceptRoutineSuccession(successorId, successionId);
    expect(result).toEqual({ successionId, status: SuccessionStatus.COMPLETED, currentGlobalAdministratorUserId: successorId });
    expect(ctx.outgoing.revokedAt).toBeInstanceOf(Date);
    expect(ctx.state.currentOwnerUserId).toBe(successorId);
    expect(ctx.succession.acceptedAt).toBeInstanceOf(Date);
    expect(ctx.succession.status).toBe(SuccessionStatus.COMPLETED);
    expect(ctx.roleRepo.save).toHaveBeenCalledTimes(2);
    expect(ctx.auditRepo.save).toHaveBeenCalledWith(expect.objectContaining({
      action: 'platform.global_administrator.succession.completed',
      metadata: expect.objectContaining({ authorityTransferred: true, assetManagerGranted: false }),
    }));
  });

  it('rejects acceptance by anyone other than the proposed successor', async () => {
    const ctx = setup();
    await expect(ctx.service.acceptRoutineSuccession(currentId, successionId)).rejects.toThrow('Only the named successor can accept this invitation.');
    expect(ctx.roleRepo.save).not.toHaveBeenCalled();
    expect(ctx.stateRepo.save).not.toHaveBeenCalled();
  });

  it('rejects a stale invitation after the active owner has changed', async () => {
    const ctx = setup();
    ctx.state.currentOwnerUserId = successorId;
    await expect(ctx.service.acceptRoutineSuccession(successorId, successionId)).rejects.toThrow('The outgoing Global Administrator is no longer current; this invitation cannot transfer authority.');
    expect(ctx.roleRepo.save).not.toHaveBeenCalled();
  });

  it('rejects an inactive or unapproved successor', async () => {
    const ctx = setup();
    ctx.userRepo.findOne.mockResolvedValue(null);
    await expect(ctx.service.acceptRoutineSuccession(successorId, successionId)).rejects.toThrow('The successor account must remain approved and active at acceptance.');
    expect(ctx.roleRepo.save).not.toHaveBeenCalled();
  });

  it('does not grant an Asset Manager role during Global Administrator succession', async () => {
    const ctx = setup();
    await ctx.service.acceptRoutineSuccession(successorId, successionId);
    expect([...new Set([...ctx.manager.getRepository.mock.calls.map((c) => c[0])])]).not.toContain('organization_membership_roles');
    expect(ctx.auditRepo.save.mock.calls[0][0].metadata.assetManagerGranted).toBe(false);
  });
});
