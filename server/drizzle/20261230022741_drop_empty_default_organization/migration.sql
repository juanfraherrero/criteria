-- 'default' (the all-zero id) was seeded for the shared token from before
-- organizations, which is gone. A fresh server doesn't need it: drop it while
-- nothing points at it. A server that recorded data keeps it, as an ordinary
-- organization named 'default'.
DO $$
BEGIN
  DELETE FROM "organizations" WHERE "id" = '00000000-0000-0000-0000-000000000000';
EXCEPTION WHEN foreign_key_violation THEN
  NULL;
END $$;
