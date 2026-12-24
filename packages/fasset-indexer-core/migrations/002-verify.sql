-- Confirms 002-destroyed-agent-vaults.sql left no destroyed vault looking live.
-- Read-only; raises if anything is wrong.

DO $$
DECLARE
  live bigint;
  info bigint;
BEGIN
  SELECT count(DISTINCT v.address_id) INTO live
    FROM agent_vault v
    JOIN agent_vault_destroyed d ON d.agent_vault_address_id = v.address_id
   WHERE NOT v.destroyed;
  SELECT count(DISTINCT i.agent_vault_address_id) INTO info
    FROM agent_vault_info i
    JOIN agent_vault_destroyed d ON d.agent_vault_address_id = i.agent_vault_address_id;
  IF live > 0 OR info > 0 THEN
    RAISE EXCEPTION
      'vaults with an AgentDestroyed event: % not marked destroyed, % still with live info',
      live, info;
  END IF;
  RAISE NOTICE 'migration 002 verified';
END $$;
