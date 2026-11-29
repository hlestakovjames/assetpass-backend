import { Injectable, OnModuleDestroy } from '@nestjs/common';
import { Pool, type PoolConfig } from 'pg';

@Injectable()
export class PlatformSuccessionExecutor implements OnModuleDestroy {
  private readonly pool: Pool;

  constructor(connectionString: string, ssl: PoolConfig['ssl'] = false) {
    this.pool = new Pool({
      connectionString,
      ssl,
      max: 2,
      connectionTimeoutMillis: 5000,
      idleTimeoutMillis: 30000,
      application_name: 'assetpass-protected-succession',
    });
  }

  async initiateRoutine(
    actorUserId: string,
    proposedSuccessorUserId: string,
    reason: string,
  ): Promise<Record<string, unknown>> {
    const result = await this.pool.query(
      'SELECT assetpass_initiate_global_administrator_succession($1, $2, $3) AS result',
      [actorUserId, proposedSuccessorUserId, reason],
    );
    return result.rows[0].result as Record<string, unknown>;
  }

  async acceptRoutine(
    actorUserId: string,
    successionId: string,
  ): Promise<Record<string, unknown>> {
    const result = await this.pool.query(
      'SELECT assetpass_accept_global_administrator_succession($1, $2) AS result',
      [actorUserId, successionId],
    );
    return result.rows[0].result as Record<string, unknown>;
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
