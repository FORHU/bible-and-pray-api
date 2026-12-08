-- Run in the disposable local test container after signing up offline-reader@example.com.
-- The entitlement requires a purchase row. This zero-cost fixture never contacts a gateway.
DO $$
DECLARE
  reader_id uuid;
  fixture_id uuid := gen_random_uuid();
BEGIN
  IF current_database() <> 'bible_offline_test' THEN
    RAISE EXCEPTION 'Expected the disposable bible_offline_test database';
  END IF;
  SELECT id INTO STRICT reader_id FROM users WHERE email = 'offline-reader@example.com' FOR UPDATE;
  IF EXISTS (SELECT 1 FROM book_entitlements WHERE user_id = reader_id AND book_id = 'ruth' AND status = 'active') THEN
    RETURN;
  END IF;
  INSERT INTO book_purchases
    (id, user_id, book_id, amount_cents, currency, provider, status, updated_at, completed_at)
    VALUES (fixture_id, reader_id, 'ruth', 0, 'USD', 'local-fixture', 'completed', now(), now());
  INSERT INTO book_entitlements (id, user_id, book_id, purchase_id)
    VALUES (gen_random_uuid(), reader_id, 'ruth', fixture_id)
    ON CONFLICT (user_id, book_id) DO UPDATE
    SET purchase_id = EXCLUDED.purchase_id, status = 'active', revoked_at = NULL, granted_at = now();
END $$;
