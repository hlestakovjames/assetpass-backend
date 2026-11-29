import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import { PlatformOwnerSuccession } from './entities/platform-owner-succession.entity';
import { PlatformOwnerSuccessionService } from './platform-owner-succession.service';
import { PlatformSuccessionExecutor } from './platform-succession-executor';

describe('PlatformOwnerSuccessionService', () => {
  const ownerId = '10000000-0000-4000-8000-000000000001';
  const successorId = '10000000-0000-4000-8000-000000000002';
  const successionId = '20000000-0000-4000-8000-000000000001';

  function setup() {
    const repository = { find: jest.fn().mockResolvedValue([]) };
    const dataSource = {
      getRepository: jest.fn().mockReturnValue(repository),
    };
    const executor = {
      initiateRoutine: jest.fn().mockResolvedValue({
        id: successionId,
        successionType: 'routine',
        status: 'approved',
        initiatedByUserId: ownerId,
        outgoingOwnerUserId: ownerId,
        proposedSuccessorUserId: successorId,
        approvedByUserId: ownerId,
        reason: 'Planned voluntary transition.',
      }),
      acceptRoutine: jest.fn().mockResolvedValue({
        successionId,
        status: 'completed',
        currentGlobalAdministratorUserId: successorId,
      }),
    };
    const service = new PlatformOwnerSuccessionService(
      dataSource as unknown as DataSource,
      executor as unknown as PlatformSuccessionExecutor,
    );
    return { service, repository, dataSource, executor };
  }

  it('delegates routine initiation to the isolated database executor after validating the request', async () => {
    const ctx = setup();
    const result = await ctx.service.initiateRoutineSuccession(
      ownerId,
      successorId,
      '  Planned voluntary transition.  ',
    );
    expect(result).toMatchObject({
      successionType: 'routine',
      status: 'approved',
      initiatedByUserId: ownerId,
      outgoingOwnerUserId: ownerId,
      proposedSuccessorUserId: successorId,
      approvedByUserId: ownerId,
    });
    expect(ctx.executor.initiateRoutine).toHaveBeenCalledWith(
      ownerId,
      successorId,
      'Planned voluntary transition.',
    );
  });

  it('rejects a same-account successor before opening a database operation', async () => {
    const ctx = setup();
    await expect(ctx.service.initiateRoutineSuccession(
      ownerId,
      ownerId,
      'Attempted same-account succession.',
    )).rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.executor.initiateRoutine).not.toHaveBeenCalled();
  });

  it('rejects a missing or too-short succession reason', async () => {
    const ctx = setup();
    await expect(ctx.service.initiateRoutineSuccession(ownerId, successorId, 'no'))
      .rejects.toBeInstanceOf(BadRequestException);
    expect(ctx.executor.initiateRoutine).not.toHaveBeenCalled();
  });

  it('maps database authorization failures to a forbidden response', async () => {
    const ctx = setup();
    ctx.executor.initiateRoutine.mockRejectedValue({
      code: '42501',
      message: 'Only the current Global Administrator can authorize routine succession.',
    });
    await expect(ctx.service.initiateRoutineSuccession(
      successorId,
      ownerId,
      'Attempted unauthorized transition.',
    )).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('delegates successor acceptance to the isolated database executor', async () => {
    const ctx = setup();
    await expect(ctx.service.acceptRoutineSuccession(successorId, successionId))
      .resolves.toEqual({
        successionId,
        status: 'completed',
        currentGlobalAdministratorUserId: successorId,
      });
    expect(ctx.executor.acceptRoutine).toHaveBeenCalledWith(successorId, successionId);
  });

  it('maps stale or already-used invitations to a conflict response', async () => {
    const ctx = setup();
    ctx.executor.acceptRoutine.mockRejectedValue({
      code: '55000',
      message: 'The outgoing Global Administrator is no longer current.',
    });
    await expect(ctx.service.acceptRoutineSuccession(successorId, successionId))
      .rejects.toBeInstanceOf(ConflictException);
  });

  it('returns only pending invitations addressed to the authenticated user', async () => {
    const ctx = setup();
    const invitations = [{ id: successionId, proposedSuccessorUserId: successorId }];
    ctx.repository.find.mockResolvedValue(invitations);
    await expect(ctx.service.getMyPendingInvitations(successorId)).resolves.toBe(invitations);
    expect(ctx.repository.find).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        proposedSuccessorUserId: successorId,
        acceptedAt: expect.anything(),
      }),
    }));
  });

  it('does not write protected governance rows through the runtime data source', async () => {
    const ctx = setup();
    await ctx.service.initiateRoutineSuccession(ownerId, successorId, 'Planned voluntary transition.');
    await ctx.service.acceptRoutineSuccession(successorId, successionId);
    expect(ctx.dataSource.getRepository).not.toHaveBeenCalledWith(PlatformOwnerSuccession);
  });
});
