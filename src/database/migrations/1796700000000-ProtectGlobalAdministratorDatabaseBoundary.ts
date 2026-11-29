import { MigrationInterface, QueryRunner } from 'typeorm';

/**
 * Separates ordinary application writes from protected Global Administrator
 * succession writes. The runtime role can continue managing non-global platform
 * appointments, but cannot alter the owner pointer or succession case records.
 * Global Administrator role writes are guarded by a database trigger and the
 * only runtime transition path is a narrow SECURITY DEFINER operation.
 */
export class ProtectGlobalAdministratorDatabaseBoundary1796700000000
  implements MigrationInterface {
  name = 'ProtectGlobalAdministratorDatabaseBoundary1796700000000';

  public async up(queryRunner: QueryRunner): Promise<void> {
    const roles = (await queryRunner.query(`
      SELECT rolname FROM pg_roles
      WHERE rolname IN (
        'assetpass_runtime',
        'assetpass_migrator',
        'assetpass_succession_executor'
      )
    `)) as Array<{ rolname: string }>;
    const present = new Set(roles.map((role) => role.rolname));
    const migrationIdentity = (await queryRunner.query('SELECT current_user AS role')) as Array<{ role: string }>;
    if (migrationIdentity[0]?.role !== 'assetpass_migrator') {
      throw new Error('Protected Global Administrator database boundary migrations must run as assetpass_migrator.');
    }
    for (const required of ['assetpass_runtime', 'assetpass_migrator', 'assetpass_succession_executor']) {
      if (!present.has(required)) {
        throw new Error(`Protected Global Administrator database boundary requires PostgreSQL role ${required} to be provisioned before migration.`);
      }
    }

    await queryRunner.query(`
      GRANT USAGE ON SCHEMA public TO assetpass_runtime, assetpass_succession_executor
    `);
    await queryRunner.query(`
      GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO assetpass_runtime
    `);
    await queryRunner.query(`
      GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA public TO assetpass_runtime
    `);
    await queryRunner.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE assetpass_migrator IN SCHEMA public
      GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO assetpass_runtime
    `);
    await queryRunner.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE assetpass_migrator IN SCHEMA public
      GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO assetpass_runtime
    `);

    await queryRunner.query(`
      GRANT SELECT ON "platform_roles" TO assetpass_runtime
    `);
    await queryRunner.query(`
      GRANT SELECT ON "platform_governance_state", "platform_owner_successions" TO assetpass_runtime
    `);
    await queryRunner.query(`
      REVOKE ALL
      ON "platform_governance_state", "platform_owner_successions"
      FROM assetpass_runtime
    `);
    await queryRunner.query(`
      GRANT SELECT ON "platform_governance_state", "platform_owner_successions"
      TO assetpass_runtime
    `);
    await queryRunner.query(`
      REVOKE TRUNCATE, REFERENCES, TRIGGER ON "platform_roles" FROM assetpass_runtime
    `);
    await queryRunner.query(`
      REVOKE ALL ON "assetpass_migrations" FROM assetpass_runtime
    `);
    await queryRunner.query(`
      REVOKE ALL ON ALL TABLES IN SCHEMA public FROM assetpass_succession_executor
    `);
    await queryRunner.query(`
      REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM assetpass_succession_executor
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.assetpass_guard_global_administrator_role_write()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $guard_global_administrator_role$
      BEGIN
        IF TG_OP = 'INSERT' AND NEW."role" = 'Global Administrator' THEN
          IF session_user = 'assetpass_succession_executor' THEN
            RETURN NEW;
          END IF;
          IF session_user = 'assetpass_migrator'
             AND NOT EXISTS (
               SELECT 1 FROM public.platform_governance_state
               WHERE "bootstrap_completed_at" IS NOT NULL
                  OR "initial_owner_user_id" IS NOT NULL
                  OR "current_owner_user_id" IS NOT NULL
             )
             AND NOT EXISTS (
               SELECT 1 FROM public.platform_roles
               WHERE "role" = 'Global Administrator' AND "revoked_at" IS NULL
             )
             AND EXISTS (
               SELECT 1 FROM public.users
               WHERE "id" = NEW."user_id"
                 AND "status" = 'active'
                 AND "approval_status" = 'approved'
                 AND "deactivated_at" IS NULL
             ) THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'Global Administrator may only be established by one-time bootstrap or changed through protected succession.'
            USING ERRCODE = '42501';
        ELSIF TG_OP = 'UPDATE'
          AND (OLD."role" = 'Global Administrator' OR NEW."role" = 'Global Administrator') THEN
          IF session_user = 'assetpass_succession_executor' THEN
            RETURN NEW;
          END IF;
          RAISE EXCEPTION 'Global Administrator appointment rows are protected from direct database mutation.'
            USING ERRCODE = '42501';
        ELSIF TG_OP = 'DELETE' AND OLD."role" = 'Global Administrator' THEN
          IF session_user = 'assetpass_succession_executor' THEN
            RETURN OLD;
          END IF;
          RAISE EXCEPTION 'Global Administrator appointment rows are protected from direct database deletion.'
            USING ERRCODE = '42501';
        END IF;

        IF TG_OP = 'DELETE' THEN
          RETURN OLD;
        END IF;
        RETURN NEW;
      END;
      $guard_global_administrator_role$;
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_protect_global_administrator_role"
      BEFORE INSERT OR UPDATE OR DELETE ON "platform_roles"
      FOR EACH ROW
      EXECUTE FUNCTION public.assetpass_guard_global_administrator_role_write()
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.assetpass_guard_platform_governance_state_write()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $guard_governance_state$
      BEGIN
        IF NEW."bootstrap_completed_at" IS NOT DISTINCT FROM OLD."bootstrap_completed_at"
           AND NEW."initial_owner_user_id" IS NOT DISTINCT FROM OLD."initial_owner_user_id"
           AND NEW."current_owner_user_id" IS NOT DISTINCT FROM OLD."current_owner_user_id" THEN
          RETURN NEW;
        END IF;

        IF session_user = 'assetpass_succession_executor'
           AND NEW."bootstrap_completed_at" IS NOT DISTINCT FROM OLD."bootstrap_completed_at"
           AND NEW."initial_owner_user_id" IS NOT DISTINCT FROM OLD."initial_owner_user_id"
           AND NEW."current_owner_user_id" IS DISTINCT FROM OLD."current_owner_user_id"
           AND EXISTS (
             SELECT 1 FROM public.platform_roles
             WHERE "user_id" = NEW."current_owner_user_id"
               AND "role" = 'Global Administrator'
               AND "revoked_at" IS NULL
           ) THEN
          RETURN NEW;
        END IF;

        IF session_user = 'assetpass_migrator'
           AND OLD."bootstrap_completed_at" IS NULL
           AND OLD."initial_owner_user_id" IS NULL
           AND OLD."current_owner_user_id" IS NULL
           AND NEW."bootstrap_completed_at" IS NOT NULL
           AND NEW."initial_owner_user_id" IS NOT NULL
           AND NEW."initial_owner_user_id" = NEW."current_owner_user_id"
           AND EXISTS (
             SELECT 1 FROM public.platform_roles
             WHERE "user_id" = NEW."initial_owner_user_id"
               AND "role" = 'Global Administrator'
               AND "revoked_at" IS NULL
           )
           AND EXISTS (
             SELECT 1 FROM public.users
             WHERE "id" = NEW."initial_owner_user_id"
               AND "status" = 'active'
               AND "approval_status" = 'approved'
               AND "deactivated_at" IS NULL
           ) THEN
          RETURN NEW;
        END IF;

        RAISE EXCEPTION 'Platform owner identity and governance pointers may only change through one-time bootstrap or protected succession.'
          USING ERRCODE = '42501';
      END;
      $guard_governance_state$;
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_protect_platform_governance_state"
      BEFORE UPDATE ON "platform_governance_state"
      FOR EACH ROW
      EXECUTE FUNCTION public.assetpass_guard_platform_governance_state_write()
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.assetpass_guard_platform_owner_succession_write()
      RETURNS trigger
      LANGUAGE plpgsql
      AS $guard_succession$
      BEGIN
        IF session_user <> 'assetpass_succession_executor' THEN
          RAISE EXCEPTION 'Protected Global Administrator succession records may only be changed by the controlled succession executor.'
            USING ERRCODE = '42501';
        END IF;
        IF TG_OP = 'DELETE' THEN
          RETURN OLD;
        END IF;
        RETURN NEW;
      END;
      $guard_succession$;
    `);

    await queryRunner.query(`
      CREATE TRIGGER "trg_protect_platform_owner_successions"
      BEFORE INSERT OR UPDATE OR DELETE ON "platform_owner_successions"
      FOR EACH ROW
      EXECUTE FUNCTION public.assetpass_guard_platform_owner_succession_write()
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.assetpass_initiate_global_administrator_succession(
        p_actor_user_id uuid,
        p_successor_user_id uuid,
        p_reason text
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, public
      AS $initiate_succession$
      DECLARE
        v_state public.platform_governance_state%ROWTYPE;
        v_successor public.users%ROWTYPE;
        v_current_owner public.users%ROWTYPE;
        v_active_owner public.platform_roles%ROWTYPE;
        v_succession_id uuid;
        v_now timestamptz := now();
      BEGIN
        IF session_user <> 'assetpass_succession_executor' THEN
          RAISE EXCEPTION 'Protected succession functions require the dedicated executor principal.'
            USING ERRCODE = '42501';
        END IF;
        IF p_actor_user_id IS NULL OR p_successor_user_id IS NULL
           OR p_actor_user_id = p_successor_user_id
           OR p_reason IS NULL OR length(btrim(p_reason)) < 5 OR length(btrim(p_reason)) > 2000 THEN
          RAISE EXCEPTION 'A different successor and a reason of 5 to 2000 characters are required.'
            USING ERRCODE = '22023';
        END IF;

        SELECT * INTO v_state
        FROM public.platform_governance_state
        WHERE "id" = 1
        FOR UPDATE;
        IF NOT FOUND OR v_state."bootstrap_completed_at" IS NULL OR v_state."current_owner_user_id" IS NULL THEN
          RAISE EXCEPTION 'The platform has no established Global Administrator governance state.'
            USING ERRCODE = '55000';
        END IF;
        IF v_state."current_owner_user_id" <> p_actor_user_id THEN
          RAISE EXCEPTION 'Only the current Global Administrator can authorize routine succession.'
            USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_current_owner
        FROM public.users
        WHERE "id" = p_actor_user_id
          AND "status" = 'active'
          AND "approval_status" = 'approved'
          AND "deactivated_at" IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'The current Global Administrator account must remain approved and active to authorize routine succession.'
            USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_active_owner
        FROM public.platform_roles
        WHERE "user_id" = p_actor_user_id
          AND "role" = 'Global Administrator'
          AND "revoked_at" IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'The current Global Administrator appointment is inconsistent with governance state.'
            USING ERRCODE = '55000';
        END IF;

        SELECT * INTO v_successor
        FROM public.users
        WHERE "id" = p_successor_user_id
          AND "status" = 'active'
          AND "approval_status" = 'approved'
          AND "deactivated_at" IS NULL;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'The proposed successor must have an approved, active AssetPass account.'
            USING ERRCODE = 'P0002';
        END IF;
        IF EXISTS (
          SELECT 1 FROM public.platform_roles
          WHERE "user_id" = p_successor_user_id
            AND "role" = 'Global Administrator'
            AND "revoked_at" IS NULL
        ) THEN
          RAISE EXCEPTION 'The proposed successor already holds an active Global Administrator appointment.'
            USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
          SELECT 1 FROM public.platform_owner_successions
          WHERE "status" IN ('pending', 'approved')
        ) THEN
          RAISE EXCEPTION 'A protected Global Administrator succession is already in progress.'
            USING ERRCODE = '23505';
        END IF;

        INSERT INTO public.platform_owner_successions (
          "succession_type", "status", "initiated_by_user_id",
          "outgoing_owner_user_id", "proposed_successor_user_id",
          "approved_by_user_id", "reason", "approved_at",
          "verification_metadata"
        ) VALUES (
          'routine', 'approved', p_actor_user_id,
          p_actor_user_id, p_successor_user_id,
          p_actor_user_id, btrim(p_reason), v_now,
          jsonb_build_object(
            'authorization', 'current_global_administrator_voluntary_transfer',
            'successorAcceptanceRequired', true
          )
        )
        RETURNING "id" INTO v_succession_id;

        INSERT INTO public.platform_audit_logs (
          "actor_user_id", "action", "entity_type", "entity_id",
          "outcome", "reason", "metadata"
        ) VALUES (
          p_actor_user_id,
          'platform.global_administrator.succession.initiated',
          'platform_owner_succession',
          v_succession_id,
          'success',
          btrim(p_reason),
          jsonb_build_object(
            'successionType', 'routine',
            'outgoingOwnerUserId', p_actor_user_id,
            'proposedSuccessorUserId', p_successor_user_id,
            'authorityTransferred', false
          )
        );

        RETURN jsonb_build_object(
          'id', v_succession_id,
          'successionType', 'routine',
          'status', 'approved',
          'initiatedByUserId', p_actor_user_id,
          'outgoingOwnerUserId', p_actor_user_id,
          'proposedSuccessorUserId', p_successor_user_id,
          'approvedByUserId', p_actor_user_id,
          'reason', btrim(p_reason),
          'approvedAt', v_now,
          'acceptedAt', NULL,
          'completedAt', NULL
        );
      END;
      $initiate_succession$;
    `);

    await queryRunner.query(`
      CREATE OR REPLACE FUNCTION public.assetpass_accept_global_administrator_succession(
        p_actor_user_id uuid,
        p_succession_id uuid
      )
      RETURNS jsonb
      LANGUAGE plpgsql
      SECURITY DEFINER
      SET search_path = pg_catalog, public
      AS $accept_succession$
      DECLARE
        v_state public.platform_governance_state%ROWTYPE;
        v_succession public.platform_owner_successions%ROWTYPE;
        v_successor public.users%ROWTYPE;
        v_outgoing_user public.users%ROWTYPE;
        v_outgoing_role public.platform_roles%ROWTYPE;
        v_new_role_id uuid;
        v_now timestamptz := now();
      BEGIN
        IF session_user <> 'assetpass_succession_executor' THEN
          RAISE EXCEPTION 'Protected succession functions require the dedicated executor principal.'
            USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_state
        FROM public.platform_governance_state
        WHERE "id" = 1
        FOR UPDATE;
        IF NOT FOUND OR v_state."bootstrap_completed_at" IS NULL OR v_state."current_owner_user_id" IS NULL THEN
          RAISE EXCEPTION 'The platform has no established Global Administrator governance state.'
            USING ERRCODE = '55000';
        END IF;

        SELECT * INTO v_succession
        FROM public.platform_owner_successions
        WHERE "id" = p_succession_id
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Protected succession invitation not found.'
            USING ERRCODE = 'P0002';
        END IF;
        IF v_succession."proposed_successor_user_id" <> p_actor_user_id THEN
          RAISE EXCEPTION 'Only the named successor can accept this invitation.'
            USING ERRCODE = '42501';
        END IF;
        IF v_succession."succession_type" <> 'routine'
           OR v_succession."status" <> 'approved'
           OR v_succession."approved_by_user_id" IS DISTINCT FROM v_succession."outgoing_owner_user_id"
           OR v_succession."initiated_by_user_id" IS DISTINCT FROM v_succession."outgoing_owner_user_id"
           OR v_succession."accepted_at" IS NOT NULL
           OR v_succession."completed_at" IS NOT NULL THEN
          RAISE EXCEPTION 'This routine succession is not fully authorized for successor acceptance.'
            USING ERRCODE = '55000';
        END IF;
        IF v_state."current_owner_user_id" IS DISTINCT FROM v_succession."outgoing_owner_user_id" THEN
          RAISE EXCEPTION 'The outgoing Global Administrator is no longer current; this invitation cannot transfer authority.'
            USING ERRCODE = '55000';
        END IF;

        SELECT * INTO v_successor
        FROM public.users
        WHERE "id" = p_actor_user_id
          AND "status" = 'active'
          AND "approval_status" = 'approved'
          AND "deactivated_at" IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'The successor account must remain approved and active at acceptance.'
            USING ERRCODE = '42501';
        END IF;

        SELECT * INTO v_outgoing_user
        FROM public.users
        WHERE "id" = v_succession."outgoing_owner_user_id"
          AND "status" = 'active'
          AND "approval_status" = 'approved'
          AND "deactivated_at" IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'Routine succession cannot complete while the outgoing Global Administrator account is inactive or unapproved.'
            USING ERRCODE = '55000';
        END IF;

        SELECT * INTO v_outgoing_role
        FROM public.platform_roles
        WHERE "user_id" = v_succession."outgoing_owner_user_id"
          AND "role" = 'Global Administrator'
          AND "revoked_at" IS NULL
        FOR UPDATE;
        IF NOT FOUND THEN
          RAISE EXCEPTION 'The outgoing Global Administrator appointment is no longer active.'
            USING ERRCODE = '55000';
        END IF;

        IF EXISTS (
          SELECT 1 FROM public.platform_roles
          WHERE "user_id" = p_actor_user_id
            AND "role" = 'Global Administrator'
            AND "revoked_at" IS NULL
          FOR UPDATE
        ) THEN
          RAISE EXCEPTION 'The proposed successor already holds an active Global Administrator appointment.'
            USING ERRCODE = '55000';
        END IF;

        UPDATE public.platform_roles
        SET "revoked_at" = v_now
        WHERE "id" = v_outgoing_role."id";

        INSERT INTO public.platform_roles (
          "user_id", "role", "assigned_by_user_id", "revoked_at", "reason"
        ) VALUES (
          p_actor_user_id,
          'Global Administrator',
          v_succession."outgoing_owner_user_id",
          NULL,
          'Protected routine succession ' || v_succession."id"::text || ': ' || v_succession."reason"
        )
        RETURNING "id" INTO v_new_role_id;

        UPDATE public.platform_governance_state
        SET "current_owner_user_id" = p_actor_user_id,
            "updated_at" = v_now
        WHERE "id" = 1;

        UPDATE public.platform_owner_successions
        SET "status" = 'completed',
            "accepted_at" = v_now,
            "completed_at" = v_now,
            "verification_metadata" = COALESCE("verification_metadata", '{}'::jsonb) ||
              jsonb_build_object(
                'successorAcceptance', 'authenticated_successor_action',
                'acceptedByUserId', p_actor_user_id,
                'completedRoleAssignmentId', v_new_role_id
              )
        WHERE "id" = v_succession."id";

        INSERT INTO public.platform_audit_logs (
          "actor_user_id", "action", "entity_type", "entity_id",
          "outcome", "reason", "metadata"
        ) VALUES (
          p_actor_user_id,
          'platform.global_administrator.succession.completed',
          'platform_owner_succession',
          v_succession."id",
          'success',
          v_succession."reason",
          jsonb_build_object(
            'successionType', 'routine',
            'outgoingOwnerUserId', v_succession."outgoing_owner_user_id",
            'incomingOwnerUserId', p_actor_user_id,
            'authorizationActorUserId', v_succession."approved_by_user_id",
            'incomingRoleAssignmentId', v_new_role_id,
            'authorityTransferred', true,
            'assetManagerGranted', false
          )
        );

        RETURN jsonb_build_object(
          'successionId', v_succession."id",
          'status', 'completed',
          'currentGlobalAdministratorUserId', p_actor_user_id
        );
      END;
      $accept_succession$;
    `);

    await queryRunner.query(`
      REVOKE ALL ON FUNCTION public.assetpass_initiate_global_administrator_succession(uuid, uuid, text) FROM PUBLIC
    `);
    await queryRunner.query(`
      REVOKE ALL ON FUNCTION public.assetpass_accept_global_administrator_succession(uuid, uuid) FROM PUBLIC
    `);
    await queryRunner.query(`
      GRANT EXECUTE ON FUNCTION public.assetpass_initiate_global_administrator_succession(uuid, uuid, text)
      TO assetpass_succession_executor
    `);
    await queryRunner.query(`
      GRANT EXECUTE ON FUNCTION public.assetpass_accept_global_administrator_succession(uuid, uuid)
      TO assetpass_succession_executor
    `);
  }

  public async down(queryRunner: QueryRunner): Promise<void> {
    const protectedHistory = (await queryRunner.query(`
      SELECT
        (SELECT COUNT(*)::int FROM "platform_owner_successions" WHERE "status" = 'completed') AS completed_count,
        (SELECT COUNT(*)::int FROM "platform_governance_state" WHERE "bootstrap_completed_at" IS NOT NULL) AS bootstrapped_count
    `)) as Array<{ completed_count: number; bootstrapped_count: number }>;
    if (Number(protectedHistory[0]?.completed_count ?? 0) > 0 || Number(protectedHistory[0]?.bootstrapped_count ?? 0) > 0) {
      throw new Error('Cannot roll back the protected Global Administrator database boundary after bootstrap or completed succession.');
    }

    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_protect_platform_owner_successions" ON "platform_owner_successions"`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_protect_platform_governance_state" ON "platform_governance_state"`);
    await queryRunner.query(`DROP TRIGGER IF EXISTS "trg_protect_global_administrator_role" ON "platform_roles"`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.assetpass_guard_platform_owner_succession_write()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.assetpass_guard_platform_governance_state_write()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.assetpass_guard_global_administrator_role_write()`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.assetpass_accept_global_administrator_succession(uuid, uuid)`);
    await queryRunner.query(`DROP FUNCTION IF EXISTS public.assetpass_initiate_global_administrator_succession(uuid, uuid, text)`);

    await queryRunner.query(`
      GRANT INSERT, UPDATE, DELETE ON "platform_governance_state", "platform_owner_successions"
      TO assetpass_runtime
    `);
    await queryRunner.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE assetpass_migrator IN SCHEMA public
      REVOKE SELECT, INSERT, UPDATE, DELETE ON TABLES FROM assetpass_runtime
    `);
    await queryRunner.query(`
      ALTER DEFAULT PRIVILEGES FOR ROLE assetpass_migrator IN SCHEMA public
      REVOKE USAGE, SELECT, UPDATE ON SEQUENCES FROM assetpass_runtime
    `);
  }
}
