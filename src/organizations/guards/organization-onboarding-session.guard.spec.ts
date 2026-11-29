import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { IsNull } from 'typeorm';
import { OrganizationOnboardingSessionGuard } from './organization-onboarding-session.guard';

describe('OrganizationOnboardingSessionGuard', () => {
  const token = 's'.repeat(43);

  function setup(session: unknown = null, suppliedToken: string | undefined = token, omitTokenHeader = false) {
    const query = {
      addSelect: jest.fn().mockReturnThis(),
      where: jest.fn().mockReturnThis(),
      andWhere: jest.fn().mockReturnThis(),
      getOne: jest.fn().mockResolvedValue(session),
    };
    const sessions = {
      createQueryBuilder: jest.fn().mockReturnValue(query),
      update: jest.fn().mockResolvedValue({ affected: 1 }),
    };
    const request: Record<string, unknown> = {
      headers: omitTokenHeader ? {} : { 'x-organization-onboarding-session': suppliedToken },
    };
    const context = {
      switchToHttp: () => ({ getRequest: () => request }),
    } as unknown as ExecutionContext;
    return { guard: new OrganizationOnboardingSessionGuard(sessions as never), sessions, query, request, context };
  }

  it.each([undefined, '', 'short', 's'.repeat(201)])(
    'rejects missing or malformed session token (%s)',
    async (suppliedToken) => {
      const { guard, sessions, context } = setup(null, suppliedToken, suppliedToken === undefined);
      await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
      expect(sessions.createQueryBuilder).not.toHaveBeenCalled();
      expect(sessions.update).not.toHaveBeenCalled();
    },
  );

  it('hashes the bearer token and attaches only the restricted application context', async () => {
    const session = {
      id: 'session-1',
      applicationId: 'application-1',
      scopes: ['application.read', 'application.evidence.upload'],
    };
    const { guard, sessions, query, request, context } = setup(session);
    await expect(guard.canActivate(context)).resolves.toBe(true);

    expect(query.where).toHaveBeenCalledWith('session.tokenHash = :tokenHash', {
      tokenHash: createHash('sha256').update(token).digest('hex'),
    });
    expect(query.addSelect).toHaveBeenCalledWith('session.tokenHash');
    expect(query.andWhere).toHaveBeenCalledWith('session.revokedAt IS NULL');
    expect(query.andWhere).toHaveBeenCalledWith('session.expiresAt > :now', {
      now: expect.any(Date),
    });
    expect(query.andWhere).toHaveBeenCalledWith('session.lastSeenAt > :idleCutoff', {
      idleCutoff: expect.any(Date),
    });
    const idleCutoff = query.andWhere.mock.calls.find(([sql]) => sql === 'session.lastSeenAt > :idleCutoff')?.[1].idleCutoff as Date;
    const expiryNow = query.andWhere.mock.calls.find(([sql]) => sql === 'session.expiresAt > :now')?.[1].now as Date;
    expect(expiryNow.getTime() - idleCutoff.getTime()).toBe(30 * 60 * 1000);

    expect(sessions.update).toHaveBeenCalledWith(
      { id: 'session-1', revokedAt: IsNull() },
      { lastSeenAt: expect.any(Date) },
    );
    expect(request.organizationOnboarding).toEqual({
      sessionId: 'session-1',
      applicationId: 'application-1',
      scopes: ['application.read', 'application.evidence.upload'],
    });
  });

  it.each([
    ['revoked', null],
    ['expired', null],
    ['idle', null],
  ])('rejects a %s session returned as unavailable by the active-session query', async (_state, session) => {
    const { guard, sessions, query, context } = setup(session);
    await expect(guard.canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
    expect(query.andWhere).toHaveBeenCalledWith('session.revokedAt IS NULL');
    expect(query.andWhere).toHaveBeenCalledWith('session.expiresAt > :now', { now: expect.any(Date) });
    expect(query.andWhere).toHaveBeenCalledWith('session.lastSeenAt > :idleCutoff', { idleCutoff: expect.any(Date) });
    expect(sessions.update).not.toHaveBeenCalled();
  });
});
