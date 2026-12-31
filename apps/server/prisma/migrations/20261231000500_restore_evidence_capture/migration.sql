BEGIN;
-- EMG-01 / DEL-03: local restore evidence for QR revocation, grant revocation and Trash transitions.
-- Still shadow capture only: nothing here is an independent receipt.
ALTER TABLE fmv.restore_ledger_events ADD COLUMN lifecycle integer;
ALTER TABLE fmv.restore_ledger_events DROP CONSTRAINT restore_ledger_events_kind_check;
ALTER TABLE fmv.restore_ledger_events ADD CONSTRAINT restore_ledger_events_kind_check
 CHECK(kind IN ('link.revoked','grant.revoked','emergency.revoked','document.trashed','document.restored'));
ALTER TABLE fmv.restore_ledger_events ADD CONSTRAINT restore_ledger_events_lifecycle_check
 CHECK(CASE WHEN kind LIKE 'document.%' THEN lifecycle IS NOT NULL AND lifecycle>=1 ELSE lifecycle IS NULL END);
ALTER TABLE fmv.restore_ledger_events DROP CONSTRAINT restore_ledger_event_source;
CREATE UNIQUE INDEX restore_ledger_event_source ON fmv.restore_ledger_events(kind,resource_id) WHERE lifecycle IS NULL;
CREATE UNIQUE INDEX restore_ledger_event_lifecycle ON fmv.restore_ledger_events(resource_id,lifecycle) WHERE lifecycle IS NOT NULL;
CREATE OR REPLACE FUNCTION fmv.capture_temporary_link_revocation(source_link_id uuid) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,occurred_at)
 SELECT patient_id,id,'link.revoked',revoked_at FROM fmv.temporary_links
 WHERE id=source_link_id AND revoked_at IS NOT NULL
 ON CONFLICT(kind,resource_id) WHERE lifecycle IS NULL DO NOTHING;
$$;
CREATE OR REPLACE FUNCTION fmv.restore_event_source_bytes(event_uuid uuid) RETURNS bytea
 LANGUAGE sql STABLE SET search_path=pg_catalog,pg_temp AS $$
 SELECT convert_to('{"eventId":'||to_json(e.id::text)::text||',"patientId":'||to_json(e.patient_id::text)::text||',"resourceId":'||to_json(e.resource_id::text)::text||',"kind":'||to_json(e.kind)::text||',"lifecycle":'||COALESCE(e.lifecycle::text,'null')||',"occurredAt":'||((extract(epoch FROM e.occurred_at)*1000)::bigint)::text||'}','UTF8')
 FROM fmv.restore_ledger_events e WHERE e.id=event_uuid;
$$;

-- Trash lifecycle: +1 per in/out transition, never writable by the runtime role.
ALTER TABLE fmv.documents ADD COLUMN trash_lifecycle integer NOT NULL DEFAULT 0 CHECK(trash_lifecycle>=0);
-- FORCE RLS applies to a non-bypass owner; these policies exist only inside this transaction.
CREATE POLICY migration_trash_backfill ON fmv.documents FOR ALL TO CURRENT_USER USING(true) WITH CHECK(true);
CREATE POLICY migration_grant_backfill ON fmv.access_grants FOR SELECT TO CURRENT_USER USING(true);
CREATE POLICY migration_emergency_backfill ON fmv.emergency_publications FOR SELECT TO CURRENT_USER USING(true);
UPDATE fmv.documents SET trash_lifecycle=1 WHERE deleted_at IS NOT NULL;
INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,lifecycle,occurred_at)
 SELECT patient_id,id,'document.trashed',1,deleted_at FROM fmv.documents WHERE deleted_at IS NOT NULL
 ON CONFLICT(resource_id,lifecycle) WHERE lifecycle IS NOT NULL DO NOTHING;
INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,occurred_at)
 SELECT patient_id,id,'grant.revoked',revoked_at FROM fmv.access_grants WHERE revoked_at IS NOT NULL
 ON CONFLICT(kind,resource_id) WHERE lifecycle IS NULL DO NOTHING;
INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,occurred_at)
 SELECT patient_id,id,'emergency.revoked',revoked_at FROM fmv.emergency_publications WHERE revoked_at IS NOT NULL
 ON CONFLICT(kind,resource_id) WHERE lifecycle IS NULL DO NOTHING;
DROP POLICY migration_trash_backfill ON fmv.documents;
DROP POLICY migration_grant_backfill ON fmv.access_grants;
DROP POLICY migration_emergency_backfill ON fmv.emergency_publications;

CREATE FUNCTION fmv.advance_trash_lifecycle() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF TG_OP='INSERT' THEN
  NEW.trash_lifecycle:=(NEW.deleted_at IS NOT NULL)::integer;
 ELSIF (OLD.deleted_at IS NULL)<>(NEW.deleted_at IS NULL) THEN
  NEW.trash_lifecycle:=OLD.trash_lifecycle+1;
 ELSE
  NEW.trash_lifecycle:=OLD.trash_lifecycle;
 END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fmv.advance_trash_lifecycle() FROM PUBLIC,fmv_app;
CREATE TRIGGER documents_trash_lifecycle BEFORE INSERT OR UPDATE ON fmv.documents
 FOR EACH ROW EXECUTE FUNCTION fmv.advance_trash_lifecycle();
-- Same transaction as the Trash change: a lifecycle step cannot be re-derived later.
CREATE FUNCTION fmv.capture_document_trash_transition() RETURNS trigger
 LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 IF (TG_OP='INSERT' AND NEW.deleted_at IS NOT NULL) OR (TG_OP='UPDATE' AND NEW.trash_lifecycle<>OLD.trash_lifecycle) THEN
  INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,lifecycle,occurred_at)
  VALUES(NEW.patient_id,NEW.id,CASE WHEN NEW.deleted_at IS NULL THEN 'document.restored' ELSE 'document.trashed' END,
   NEW.trash_lifecycle,COALESCE(NEW.deleted_at,clock_timestamp()))
  ON CONFLICT(resource_id,lifecycle) WHERE lifecycle IS NOT NULL DO NOTHING;
 END IF;
 RETURN NULL;
END $$;
REVOKE ALL ON FUNCTION fmv.capture_document_trash_transition() FROM PUBLIC,fmv_app;
CREATE TRIGGER documents_trash_restore_capture AFTER INSERT OR UPDATE OF deleted_at ON fmv.documents
 FOR EACH ROW EXECUTE FUNCTION fmv.capture_document_trash_transition();

-- Revocation intents are the durable source; capture runs after the denial commits and may be retried.
CREATE FUNCTION fmv.capture_emergency_qr_revocation(source_publication_id uuid) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,occurred_at)
 SELECT patient_id,id,'emergency.revoked',revoked_at FROM fmv.emergency_publications
 WHERE id=source_publication_id AND revoked_at IS NOT NULL
 ON CONFLICT(kind,resource_id) WHERE lifecycle IS NULL DO NOTHING;
$$;
CREATE FUNCTION fmv.capture_grant_revocations(source_patient_id uuid) RETURNS void
 LANGUAGE sql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 INSERT INTO fmv.restore_ledger_events(patient_id,resource_id,kind,occurred_at)
 SELECT g.patient_id,g.id,'grant.revoked',g.revoked_at FROM fmv.access_grants g
 WHERE g.patient_id=source_patient_id AND g.revoked_at IS NOT NULL
  AND NOT EXISTS(SELECT 1 FROM fmv.restore_ledger_events e WHERE e.kind='grant.revoked' AND e.resource_id=g.id AND e.lifecycle IS NULL)
 ORDER BY g.revoked_at,g.id LIMIT 200
 ON CONFLICT(kind,resource_id) WHERE lifecycle IS NULL DO NOTHING;
$$;
REVOKE ALL ON FUNCTION fmv.capture_emergency_qr_revocation(uuid),fmv.capture_grant_revocations(uuid) FROM PUBLIC,fmv_app;
GRANT EXECUTE ON FUNCTION fmv.capture_emergency_qr_revocation(uuid),fmv.capture_grant_revocations(uuid) TO fmv_app;
CREATE POLICY emergency_publication_restore_capture_read ON fmv.emergency_publications FOR SELECT TO PUBLIC
 USING(revoked_at IS NOT NULL AND current_user=pg_catalog.pg_get_userbyid(
 (SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid='fmv.capture_emergency_qr_revocation(uuid)'::pg_catalog.regprocedure)));
CREATE POLICY access_grant_restore_capture_read ON fmv.access_grants FOR SELECT TO PUBLIC
 USING(revoked_at IS NOT NULL AND current_user=pg_catalog.pg_get_userbyid(
 (SELECT p.proowner FROM pg_catalog.pg_proc p WHERE p.oid='fmv.capture_grant_revocations(uuid)'::pg_catalog.regprocedure)));
-- A revoked QR stays as pending intent; no confirmation mechanism exists yet.
CREATE TRIGGER emergency_publication_restore_intent_retention BEFORE DELETE ON fmv.emergency_publications
 FOR EACH ROW EXECUTE FUNCTION fmv.preserve_temporary_link_restore_intent();

-- SEC-03 activity reads.
CREATE INDEX emergency_publication_events_time ON fmv.emergency_publication_events(publication_id,recorded_at DESC,id DESC);
COMMIT;
