-- Confirms 003-failed-xrp-payment-values.sql left no failed payment with a value.
-- Read-only; raises if anything is wrong.

DO $$
DECLARE
  n bigint;
BEGIN
  SELECT count(*) INTO n
    FROM underlying_transaction
   WHERE result IS NOT NULL AND result <> 'tesSUCCESS' AND value <> 0;
  IF n > 0 THEN
    RAISE EXCEPTION '% transactions with a result other than tesSUCCESS still carry a value', n;
  END IF;
  RAISE NOTICE 'migration 003 verified';
END $$;
