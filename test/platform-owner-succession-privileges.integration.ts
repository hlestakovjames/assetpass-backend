import assert from 'node:assert/strict';
import { Pool } from 'pg';

async function expectDenied(pool: Pool, sql: string, values: unknown[] = []) {
  try {
    await pool.query(sql, values);
  } catch (error) {
    assert.equal((error as { code?: string }).code, '42501', 'Expected PostgreSQL insufficient_privilege.');
    return;
  }
  throw new Error(`Expected runtime/executor database operation to be denied: ${sql}`);
}

async function run() {
  assert.equal(process.env.CI, 'true', 'This privilege probe must run only against disposable CI PostgreSQL.');
  const runtimeUrl = process.env.DATABASE_URL;
  const executorUrl = process.env.SUCCESSION_DATABASE_URL;
  assert.ok(runtimeUrl, 'DATABASE_URL must identify the restricted runtime principal.');
  assert.ok(executorUrl, 'SUCCESSION_DATABASE_URL must identify the narrow succession executor.');

  const runtime = new Pool({ connectionString: runtimeUrl, max: 1 });
  const executor = new Pool({ connectionString: executorUrl, max: 1 });
  try {
    const runtimeIdentity = await runtime.query('SELECT current_user AS role');
    const executorIdentity = await executor.query('SELECT current_user AS role');
    assert.equal(runtimeIdentity.rows[0].role, 'assetpass_runtime');
    assert.equal(executorIdentity.rows[0].role, 'assetpass_succession_executor');

    await runtime.query('SELECT id FROM platform_governance_state WHERE id = 1');
    await runtime.query('SELECT id FROM platform_roles LIMIT 1');
    await runtime.query('SELECT id FROM platform_owner_successions LIMIT 1');

    await expectDenied(
      runtime,
      'UPDATE platform_governance_state SET current_owner_user_id = gen_random_uuid() WHERE id = 1',
    );
    await expectDenied(
      runtime,
      `INSERT INTO platform_roles (user_id, role, assigned_by_user_id, reason)
       VALUES (gen_random_uuid(), 'Global Administrator', NULL, 'direct runtime SQL attempt')`,
    );
    await expectDenied(
      runtime,
      `INSERT INTO platform_owner_successions
         (succession_type, status, initiated_by_user_id, proposed_successor_user_id, reason)
       VALUES ('routine', 'pending', gen_random_uuid(), gen_random_uuid(), 'direct runtime SQL attempt')`,
    );
    await expectDenied(runtime, 'TRUNCATE TABLE platform_roles');
    await expectDenied(
      runtime,
      'SELECT assetpass_initiate_global_administrator_succession(gen_random_uuid(), gen_random_uuid(), $1)',
      ['unauthorized runtime function attempt'],
    );

    await expectDenied(executor, 'SELECT id FROM platform_roles LIMIT 1');
    await expectDenied(executor, 'UPDATE platform_governance_state SET updated_at = now() WHERE id = 1');

    let executorFunctionReachedDatabaseGuard = false;
    try {
      await executor.query(
        'SELECT assetpass_initiate_global_administrator_succession($1, $2, $3)',
        ['11111111-1111-4111-8111-111111111111', '22222222-2222-4222-8222-222222222222', 'CI function permission probe'],
      );
    } catch (error) {
      const code = (error as { code?: string }).code;
      executorFunctionReachedDatabaseGuard = code === '55000';
    }
    assert.ok(
      executorFunctionReachedDatabaseGuard,
      'Executor must be able to execute the protected function, which should fail closed because CI has not bootstrapped an owner yet.',
    );

    console.log('PASS: runtime can read protected governance records but cannot mutate owner state, Global Administrator appointments, succession cases, truncate role rows or execute protected succession functions.');
    console.log('PASS: succession executor has no direct table read/write access and can execute only the protected database operation.');
  } finally {
    await runtime.end();
    await executor.end();
  }
}

run().catch((error) => {
  process.stderr.write(String(error?.stack ?? error) + '\n');
  process.exitCode = 1;
});
