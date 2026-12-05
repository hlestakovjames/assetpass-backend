import { QueryRunner } from 'typeorm';
import { RegisterOrganizationSaleDelegationPermission1797200000000 } from './migrations/1797200000000-RegisterOrganizationSaleDelegationPermission';

describe('RegisterOrganizationSaleDelegationPermission1797200000000', () => {
  it('preserves a permission row that existed before this migration', async () => {
    const query = jest.fn()
      .mockResolvedValueOnce(undefined) // ownership table
      .mockResolvedValueOnce([]) // ON CONFLICT: no row inserted
      .mockResolvedValueOnce([]) // no migration-owned permission
      .mockResolvedValueOnce(undefined); // drop ownership table
    const queryRunner = { query } as unknown as QueryRunner;
    const migration = new RegisterOrganizationSaleDelegationPermission1797200000000();

    await migration.up(queryRunner);
    await migration.down(queryRunner);

    expect(query).toHaveBeenCalledTimes(4);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM "permissions"'))).toBe(false);
    expect(query.mock.calls[3][0]).toContain('DROP TABLE');
  });

  it('removes only the permission row inserted by this migration when it has no grants', async () => {
    const permissionId = 'b7f5c56a-17e4-4a2d-9f2b-0d58ef4c1b32';
    const query = jest.fn()
      .mockResolvedValueOnce(undefined) // ownership table
      .mockResolvedValueOnce([{ id: permissionId }]) // permission inserted
      .mockResolvedValueOnce(undefined) // ownership marker
      .mockResolvedValueOnce([{ permission_id: permissionId }]) // migration-owned row
      .mockResolvedValueOnce([]) // no role grants
      .mockResolvedValueOnce(undefined) // delete permission
      .mockResolvedValueOnce(undefined); // drop ownership table
    const queryRunner = { query } as unknown as QueryRunner;
    const migration = new RegisterOrganizationSaleDelegationPermission1797200000000();

    await migration.up(queryRunner);
    await migration.down(queryRunner);

    expect(query).toHaveBeenCalledTimes(7);
    expect(query.mock.calls[5][0]).toContain('DELETE FROM "permissions"');
    expect(query.mock.calls[5][1]).toEqual([permissionId]);
    expect(query.mock.calls[6][0]).toContain('DROP TABLE');
  });

  it('refuses to roll back a migration-owned permission while role grants reference it', async () => {
    const permissionId = 'b7f5c56a-17e4-4a2d-9f2b-0d58ef4c1b32';
    const query = jest.fn()
      .mockResolvedValueOnce(undefined) // ownership table
      .mockResolvedValueOnce([{ id: permissionId }]) // permission inserted
      .mockResolvedValueOnce(undefined) // ownership marker
      .mockResolvedValueOnce([{ permission_id: permissionId }]) // migration-owned row
      .mockResolvedValueOnce([{ '?column?': 1 }]); // referenced by a role grant
    const queryRunner = { query } as unknown as QueryRunner;
    const migration = new RegisterOrganizationSaleDelegationPermission1797200000000();

    await migration.up(queryRunner);
    await expect(migration.down(queryRunner)).rejects.toThrow(
      'Cannot remove sale-delegation management permission while organization role grants reference it.',
    );

    expect(query).toHaveBeenCalledTimes(5);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('DELETE FROM "permissions"'))).toBe(false);
    expect(query.mock.calls.some(([sql]) => String(sql).includes('DROP TABLE'))).toBe(false);
  });
});
