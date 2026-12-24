-- Backfills agent vaults destroyed before the AgentDestroyed fix.
--
-- EVENTS.ASSET_MANAGER held "AgentDestroyed" twice, so the handler that marks a
-- vault destroyed and drops its AgentVaultInfo never ran: only the event row was
-- stored. The watchdog later set destroyed on most of them, once the vault's
-- info call started reverting, but never removed the stale AgentVaultInfo, which
-- the api still serves as live state.
--
-- Every AgentDestroyed is in agent_vault_destroyed, so this brings each vault in
-- line with what the fixed handler would have written. Idempotent.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 002-destroyed-agent-vaults.sql

BEGIN;

-- serialise concurrent runners; released on commit
SELECT pg_advisory_xact_lock(4051982002);

DELETE FROM agent_vault_info i
 USING agent_vault_destroyed d
 WHERE i.agent_vault_address_id = d.agent_vault_address_id;

UPDATE agent_vault v
   SET destroyed = true
  FROM agent_vault_destroyed d
 WHERE v.address_id = d.agent_vault_address_id
   AND NOT v.destroyed;

COMMIT;
