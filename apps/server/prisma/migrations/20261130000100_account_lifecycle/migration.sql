BEGIN;
CREATE SEQUENCE fmv.auth_lifecycle_order AS bigint START 1 CACHE 1 NO CYCLE;
REVOKE ALL ON SEQUENCE fmv.auth_lifecycle_order FROM PUBLIC;
GRANT USAGE ON SEQUENCE fmv.auth_lifecycle_order TO fmv_app;

CREATE TABLE fmv.auth_lifecycle (
 issuer text NOT NULL, subject text NOT NULL,
 generation bigint NOT NULL DEFAULT 0 CHECK(generation>=0),
 deactivated_at timestamptz(3),
 last_kind text CHECK(last_kind IN ('deactivated','reactivated','sessions.revoked')),
 created_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
 changed_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
 PRIMARY KEY(issuer,subject),
 CHECK(length(issuer) BETWEEN 1 AND 2048 AND length(subject) BETWEEN 1 AND 2048),
 CHECK((generation=0)=(last_kind IS NULL))
);
CREATE TABLE fmv.auth_lifecycle_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 issuer text NOT NULL,subject text NOT NULL,generation bigint NOT NULL CHECK(generation>0),
 kind text NOT NULL CHECK(kind IN ('deactivated','reactivated','sessions.revoked')),
 recorded_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
 FOREIGN KEY(issuer,subject) REFERENCES fmv.auth_lifecycle(issuer,subject) ON DELETE RESTRICT,
 UNIQUE(issuer,subject,generation)
);
CREATE FUNCTION fmv.guard_auth_lifecycle() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  IF NEW.generation<>0 OR NEW.deactivated_at IS NOT NULL OR NEW.last_kind IS NOT NULL THEN
   RAISE EXCEPTION 'Invalid initial lifecycle' USING ERRCODE='23514';
  END IF;
  NEW.created_at:=statement_timestamp(); NEW.changed_at:=NEW.created_at; RETURN NEW;
 END IF;
 IF ROW(NEW.issuer,NEW.subject,NEW.created_at,NEW.generation) IS DISTINCT FROM ROW(OLD.issuer,OLD.subject,OLD.created_at,OLD.generation) THEN
  RAISE EXCEPTION 'Immutable lifecycle identity' USING ERRCODE='23514';
 END IF;
 IF NEW.last_kind='deactivated' AND OLD.deactivated_at IS NULL AND NEW.deactivated_at IS NOT NULL THEN
  NEW.deactivated_at:=statement_timestamp();
 ELSIF NEW.last_kind='reactivated' AND OLD.deactivated_at IS NOT NULL AND NEW.deactivated_at IS NULL THEN
  NULL;
 ELSIF NEW.last_kind='sessions.revoked' AND NEW.deactivated_at IS NOT DISTINCT FROM OLD.deactivated_at THEN
  NULL;
 ELSE RAISE EXCEPTION 'Invalid lifecycle transition' USING ERRCODE='23514'; END IF;
 NEW.generation:=nextval('fmv.auth_lifecycle_order');
 IF NEW.generation<=OLD.generation THEN RAISE EXCEPTION 'Invalid lifecycle order' USING ERRCODE='23514'; END IF;
 NEW.changed_at:=statement_timestamp(); RETURN NEW;
END $$;
CREATE FUNCTION fmv.guard_auth_lifecycle_event() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 IF NOT EXISTS(SELECT 1 FROM fmv.auth_lifecycle s WHERE s.issuer=NEW.issuer AND s.subject=NEW.subject AND s.generation=NEW.generation AND s.last_kind=NEW.kind) THEN
  RAISE EXCEPTION 'Invalid lifecycle audit' USING ERRCODE='23514';
 END IF;
 RETURN NEW;
END $$;
CREATE FUNCTION fmv.audit_auth_lifecycle() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO fmv.auth_lifecycle_events(issuer,subject,generation,kind) VALUES(NEW.issuer,NEW.subject,NEW.generation,NEW.last_kind);
 RETURN NEW;
END $$;
CREATE TRIGGER auth_lifecycle_guard BEFORE INSERT OR UPDATE ON fmv.auth_lifecycle FOR EACH ROW EXECUTE FUNCTION fmv.guard_auth_lifecycle();
CREATE TRIGGER auth_lifecycle_audit AFTER UPDATE ON fmv.auth_lifecycle FOR EACH ROW EXECUTE FUNCTION fmv.audit_auth_lifecycle();
CREATE TRIGGER auth_lifecycle_event_guard BEFORE INSERT ON fmv.auth_lifecycle_events FOR EACH ROW EXECUTE FUNCTION fmv.guard_auth_lifecycle_event();
REVOKE ALL ON FUNCTION fmv.guard_auth_lifecycle(),fmv.guard_auth_lifecycle_event(),fmv.audit_auth_lifecycle() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmv.guard_auth_lifecycle(),fmv.guard_auth_lifecycle_event(),fmv.audit_auth_lifecycle() TO fmv_app;
REVOKE ALL ON fmv.auth_lifecycle,fmv.auth_lifecycle_events FROM PUBLIC,fmv_app;
GRANT SELECT ON fmv.auth_lifecycle,fmv.auth_lifecycle_events TO fmv_app;
GRANT INSERT(issuer,subject) ON fmv.auth_lifecycle TO fmv_app;
GRANT UPDATE(deactivated_at,last_kind) ON fmv.auth_lifecycle TO fmv_app;
GRANT INSERT(issuer,subject,generation,kind) ON fmv.auth_lifecycle_events TO fmv_app;
ALTER TABLE fmv.auth_lifecycle ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.auth_lifecycle FORCE ROW LEVEL SECURITY;
ALTER TABLE fmv.auth_lifecycle_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.auth_lifecycle_events FORCE ROW LEVEL SECURITY;
CREATE POLICY backend_lifecycle_select ON fmv.auth_lifecycle FOR SELECT TO fmv_app USING(true);
CREATE POLICY backend_lifecycle_insert ON fmv.auth_lifecycle FOR INSERT TO fmv_app WITH CHECK(true);
CREATE POLICY backend_lifecycle_update ON fmv.auth_lifecycle FOR UPDATE TO fmv_app USING(true) WITH CHECK(true);
CREATE POLICY backend_lifecycle_event_select ON fmv.auth_lifecycle_events FOR SELECT TO fmv_app USING(true);
CREATE POLICY backend_lifecycle_event_insert ON fmv.auth_lifecycle_events FOR INSERT TO fmv_app WITH CHECK(true);

ALTER TABLE fmv.auth_sessions ADD COLUMN issuer text, ADD COLUMN generation bigint;
ALTER TABLE fmv.auth_sessions ADD CONSTRAINT auth_session_binding CHECK((issuer IS NULL AND generation IS NULL) OR (issuer IS NOT NULL AND user_id IS NOT NULL AND generation IS NOT NULL AND generation>=0));
ALTER TABLE fmv.auth_sessions ADD CONSTRAINT auth_session_lifecycle FOREIGN KEY(issuer,user_id) REFERENCES fmv.auth_lifecycle(issuer,subject) ON DELETE RESTRICT;
CREATE INDEX auth_sessions_identity ON fmv.auth_sessions(issuer,user_id);
COMMIT;
