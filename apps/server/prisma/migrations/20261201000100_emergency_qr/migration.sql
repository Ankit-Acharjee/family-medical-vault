BEGIN;
CREATE TABLE fmv.emergency_publications (
 id uuid PRIMARY KEY,
 patient_id uuid NOT NULL REFERENCES fmv.persons(id) ON DELETE CASCADE,
 creator_account_id uuid NOT NULL REFERENCES fmv.app_accounts(id),
 source_revision integer NOT NULL,
 selected_fields text[] NOT NULL CHECK(cardinality(selected_fields) BETWEEN 1 AND 3 AND array_ndims(selected_fields)=1 AND array_position(selected_fields,NULL) IS NULL AND selected_fields <@ ARRAY['contactName','contactRelationship','contactPhone']),
 request_id uuid NOT NULL, payload_sha256 text NOT NULL CHECK(payload_sha256 ~ '^[a-f0-9]{64}$'),
 token_sha256 text NOT NULL UNIQUE CHECK(token_sha256 ~ '^[a-f0-9]{64}$'),
 created_at timestamptz(3) NOT NULL DEFAULT clock_timestamp(),
 expires_at timestamptz(3) NOT NULL,
 revoked_at timestamptz(3), revoker_account_id uuid REFERENCES fmv.app_accounts(id),
 FOREIGN KEY(patient_id,source_revision) REFERENCES fmv.emergency_profile_entries(patient_id,revision),
 UNIQUE(patient_id,request_id), CHECK((revoked_at IS NULL)=(revoker_account_id IS NULL)),
 CHECK(expires_at>created_at AND expires_at<=created_at+interval '168 hours')
);
CREATE INDEX emergency_publications_patient ON fmv.emergency_publications(patient_id,created_at DESC,id);
CREATE FUNCTION fmv.guard_emergency_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE owner_id uuid; src jsonb; rev integer; k text;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('access-patient:'||NEW.patient_id::text,0));
 SELECT owner_account_id INTO owner_id FROM fmv.persons WHERE id=NEW.patient_id;
 IF TG_OP='UPDATE' THEN
  IF ROW(NEW.id,NEW.patient_id,NEW.creator_account_id,NEW.source_revision,NEW.selected_fields,NEW.request_id,NEW.payload_sha256,NEW.token_sha256,NEW.created_at,NEW.expires_at) IS DISTINCT FROM ROW(OLD.id,OLD.patient_id,OLD.creator_account_id,OLD.source_revision,OLD.selected_fields,OLD.request_id,OLD.payload_sha256,OLD.token_sha256,OLD.created_at,OLD.expires_at) OR OLD.revoked_at IS NOT NULL OR NEW.revoked_at IS NULL OR owner_id IS DISTINCT FROM NEW.revoker_account_id OR owner_id IS NULL THEN
   RAISE EXCEPTION 'Invalid emergency revocation' USING ERRCODE='23514';
  END IF;
  NEW.revoked_at:=date_trunc('milliseconds',clock_timestamp()); RETURN NEW;
 END IF;
 IF owner_id IS NULL OR owner_id IS DISTINCT FROM NEW.creator_account_id OR NEW.revoked_at IS NOT NULL OR NEW.revoker_account_id IS NOT NULL THEN RAISE EXCEPTION 'Invalid emergency publication owner' USING ERRCODE='23514'; END IF;
 SELECT revision,fields INTO rev,src FROM fmv.emergency_profile_entries WHERE patient_id=NEW.patient_id ORDER BY revision DESC LIMIT 1;
 IF rev IS DISTINCT FROM NEW.source_revision OR NEW.selected_fields IS DISTINCT FROM (SELECT array_agg(x ORDER BY x) FROM (SELECT DISTINCT unnest(NEW.selected_fields) x) s) THEN RAISE EXCEPTION 'Invalid emergency publication source' USING ERRCODE='23514'; END IF;
 FOREACH k IN ARRAY NEW.selected_fields LOOP
  IF k NOT IN ('contactName','contactRelationship','contactPhone') OR src->>k IS NULL OR length(src->>k)=0 THEN RAISE EXCEPTION 'Invalid emergency public field' USING ERRCODE='23514'; END IF;
 END LOOP;
 NEW.created_at:=date_trunc('milliseconds',clock_timestamp());
 IF NEW.expires_at<=NEW.created_at OR NEW.expires_at>NEW.created_at+interval '168 hours' THEN RAISE EXCEPTION 'Invalid emergency publication expiry' USING ERRCODE='23514'; END IF;
 IF (SELECT count(*) FROM fmv.emergency_publications WHERE patient_id=NEW.patient_id AND revoked_at IS NULL AND expires_at>clock_timestamp())>=20 THEN RAISE EXCEPTION 'Emergency publication capacity' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
CREATE TRIGGER emergency_publication_guard BEFORE INSERT OR UPDATE ON fmv.emergency_publications FOR EACH ROW EXECUTE FUNCTION fmv.guard_emergency_publication();
CREATE TABLE fmv.emergency_publication_events (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 publication_id uuid NOT NULL REFERENCES fmv.emergency_publications(id) ON DELETE CASCADE,
 actor_account_id uuid REFERENCES fmv.app_accounts(id),
 kind text NOT NULL CHECK(kind IN ('emergency.published','emergency.revoked','emergency.public-viewed')),
 recorded_at timestamptz(3) NOT NULL DEFAULT statement_timestamp(),
 retention_until timestamptz(3)
);
CREATE UNIQUE INDEX emergency_publication_transitions ON fmv.emergency_publication_events(publication_id,kind) WHERE kind<>'emergency.public-viewed';
CREATE FUNCTION fmv.guard_emergency_publication_event() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE l fmv.emergency_publications; owner_id uuid; rev integer; patient uuid;
BEGIN
 SELECT patient_id INTO patient FROM fmv.emergency_publications WHERE id=NEW.publication_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing emergency publication' USING ERRCODE='23514'; END IF;
 PERFORM pg_advisory_xact_lock(hashtextextended('access-patient:'||patient::text,0));
 SELECT * INTO l FROM fmv.emergency_publications WHERE id=NEW.publication_id;
 IF NOT FOUND THEN RAISE EXCEPTION 'Missing emergency publication' USING ERRCODE='23514'; END IF;
 SELECT owner_account_id INTO owner_id FROM fmv.persons WHERE id=l.patient_id;
 SELECT revision INTO rev FROM fmv.emergency_profile_entries WHERE patient_id=l.patient_id ORDER BY revision DESC LIMIT 1;
 IF (NEW.kind='emergency.published' AND NEW.actor_account_id IS DISTINCT FROM l.creator_account_id) OR
    (NEW.kind='emergency.revoked' AND (l.revoked_at IS NULL OR NEW.actor_account_id IS DISTINCT FROM l.revoker_account_id)) OR
    (NEW.kind='emergency.public-viewed' AND (NEW.actor_account_id IS NOT NULL OR l.revoked_at IS NOT NULL OR l.expires_at<=clock_timestamp() OR owner_id IS DISTINCT FROM l.creator_account_id OR rev IS DISTINCT FROM l.source_revision)) THEN RAISE EXCEPTION 'Invalid emergency publication event' USING ERRCODE='23514'; END IF;
 NEW.recorded_at:=statement_timestamp(); NEW.retention_until:=CASE WHEN NEW.kind='emergency.public-viewed' THEN NEW.recorded_at+interval '90 days' ELSE NULL END; RETURN NEW;
END $$;
CREATE FUNCTION fmv.audit_emergency_publication() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
BEGIN
 INSERT INTO fmv.emergency_publication_events(publication_id,actor_account_id,kind) VALUES(NEW.id,CASE WHEN TG_OP='INSERT' THEN NEW.creator_account_id ELSE NEW.revoker_account_id END,CASE WHEN TG_OP='INSERT' THEN 'emergency.published' ELSE 'emergency.revoked' END);
 RETURN NEW;
END $$;
CREATE TRIGGER emergency_publication_audit AFTER INSERT OR UPDATE ON fmv.emergency_publications FOR EACH ROW EXECUTE FUNCTION fmv.audit_emergency_publication();
CREATE TRIGGER emergency_publication_event_guard BEFORE INSERT ON fmv.emergency_publication_events FOR EACH ROW EXECUTE FUNCTION fmv.guard_emergency_publication_event();
REVOKE ALL ON FUNCTION fmv.guard_emergency_publication(),fmv.guard_emergency_publication_event(),fmv.audit_emergency_publication() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmv.guard_emergency_publication(),fmv.guard_emergency_publication_event(),fmv.audit_emergency_publication() TO fmv_app;
REVOKE ALL ON fmv.emergency_publications,fmv.emergency_publication_events FROM PUBLIC,fmv_app;
GRANT SELECT ON fmv.emergency_publications,fmv.emergency_publication_events TO fmv_app;
GRANT INSERT(id,patient_id,creator_account_id,source_revision,selected_fields,request_id,payload_sha256,token_sha256,expires_at) ON fmv.emergency_publications TO fmv_app;
GRANT UPDATE(revoked_at,revoker_account_id) ON fmv.emergency_publications TO fmv_app;
GRANT INSERT(publication_id,actor_account_id,kind) ON fmv.emergency_publication_events TO fmv_app;
ALTER TABLE fmv.emergency_publications ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.emergency_publications FORCE ROW LEVEL SECURITY;
ALTER TABLE fmv.emergency_publication_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.emergency_publication_events FORCE ROW LEVEL SECURITY;
CREATE POLICY emergency_publication_read ON fmv.emergency_publications FOR SELECT TO fmv_app USING(true);
CREATE POLICY emergency_publication_insert ON fmv.emergency_publications FOR INSERT TO fmv_app WITH CHECK(true);
CREATE POLICY emergency_publication_update ON fmv.emergency_publications FOR UPDATE TO fmv_app USING(true) WITH CHECK(true);
CREATE POLICY emergency_publication_event_read ON fmv.emergency_publication_events FOR SELECT TO fmv_app USING(true);
CREATE POLICY emergency_publication_event_insert ON fmv.emergency_publication_events FOR INSERT TO fmv_app WITH CHECK(true);
COMMIT;
