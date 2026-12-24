-- Zeroes the value of failed XRP payments.
--
-- A tec result is recorded in a validated ledger and charges the fee, but
-- delivers nothing. The ripple indexer stored such payments with their Amount;
-- it now stores 0. The transactions, their result and their payment references
-- stay, since a failed redemption payment is still proven through FDC.
--
-- Only the ripple indexer sets result, so utxo chains' rows (result null) are
-- untouched. Idempotent.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f 003-failed-xrp-payment-values.sql

BEGIN;

-- serialise concurrent runners; released on commit
SELECT pg_advisory_xact_lock(4051982003);

UPDATE underlying_transaction
   SET value = 0
 WHERE result IS NOT NULL
   AND result <> 'tesSUCCESS'
   AND value <> 0;

COMMIT;
