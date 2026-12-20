-- Access rules for one Longhand database. Used by setup-db.sh and restore.ts, and safe to run again.
-- Run as the Mac user, who owns the tables. The app can read and change rows, and nothing else.
DO $$
BEGIN
  IF current_database() !~ '^longhand(_[a-z0-9_]+)?$' THEN
    RAISE EXCEPTION 'refusing to change access on a database that is not Longhand''s';
  END IF;
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM PUBLIC', current_database());
  EXECUTE format('REVOKE ALL ON DATABASE %I FROM longhand_app', current_database());
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO longhand_app', current_database());
END
$$;

REVOKE ALL ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM longhand_app;
GRANT USAGE ON SCHEMA public TO longhand_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO longhand_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO longhand_app;
