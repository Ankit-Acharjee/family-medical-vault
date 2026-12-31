BEGIN;
CREATE FUNCTION fmv.document_labels_valid(v TEXT[]) RETURNS BOOLEAN LANGUAGE sql IMMUTABLE SET search_path=pg_catalog AS $$
 SELECT cardinality(v)<=6 AND array_ndims(v) IS NOT DISTINCT FROM CASE WHEN cardinality(v)=0 THEN NULL ELSE 1 END
  AND NOT EXISTS(SELECT 1 FROM unnest(v) l WHERE l IS NULL OR char_length(l) NOT BETWEEN 1 AND 40 OR l<>btrim(l) OR l ~ '[[:cntrl:]]')
  AND (SELECT count(DISTINCT lower(l)) FROM unnest(v) l)=cardinality(v)
$$;
REVOKE ALL ON FUNCTION fmv.document_labels_valid(TEXT[]) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION fmv.document_labels_valid(TEXT[]) TO fmv_app;
CREATE TABLE fmv.document_details (
 document_id UUID PRIMARY KEY,
 patient_id UUID NOT NULL,
 doc_type TEXT CHECK(doc_type IN ('lab_report','prescription','discharge_summary','imaging_report','other')),
 document_date DATE CHECK(document_date BETWEEN DATE '1900-01-01' AND DATE '2100-12-31'),
 date_role TEXT CHECK(date_role IN ('report','collection','other')),
 provider TEXT CHECK(provider IS NULL OR (char_length(provider) BETWEEN 1 AND 120 AND provider=btrim(provider) AND provider !~ '[[:cntrl:]]')),
 labels TEXT[] NOT NULL DEFAULT '{}' CHECK(fmv.document_labels_valid(labels)),
 origins JSONB NOT NULL DEFAULT '{}' CHECK(jsonb_typeof(origins)='object' AND octet_length(origins::text)<=2000),
 revision INTEGER NOT NULL CHECK(revision>0),
 request_id UUID NOT NULL,
 payload_hash TEXT NOT NULL CHECK(payload_hash ~ '^[a-f0-9]{64}$'),
 actor_account_id UUID NOT NULL REFERENCES fmv.app_accounts(id) ON DELETE RESTRICT,
 updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT document_details_date_role CHECK((document_date IS NULL)=(date_role IS NULL)),
 CONSTRAINT document_details_source FOREIGN KEY(patient_id,document_id) REFERENCES fmv.documents(patient_id,id) ON DELETE CASCADE
);
CREATE INDEX document_details_patient ON fmv.document_details(patient_id,document_date DESC);
CREATE FUNCTION fmv.validate_document_details() RETURNS trigger LANGUAGE plpgsql SET search_path=pg_catalog AS $$
DECLARE d RECORD;
BEGIN
 SELECT state,deleted_at INTO d FROM fmv.documents WHERE id=NEW.document_id AND patient_id=NEW.patient_id FOR NO KEY UPDATE;
 IF NOT FOUND OR d.state<>'ready' OR d.deleted_at IS NOT NULL THEN RAISE EXCEPTION 'Invalid details source' USING ERRCODE='23514'; END IF;
 IF (TG_OP='INSERT' AND NEW.revision<>1) OR (TG_OP='UPDATE' AND NEW.revision<>OLD.revision+1) THEN RAISE EXCEPTION 'Invalid details revision' USING ERRCODE='23514'; END IF;
 NEW.updated_at:=clock_timestamp();
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION fmv.validate_document_details() FROM PUBLIC;
CREATE TRIGGER document_details_guard BEFORE INSERT OR UPDATE ON fmv.document_details FOR EACH ROW EXECUTE FUNCTION fmv.validate_document_details();
ALTER TABLE fmv.document_details ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.document_details FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fmv.document_details FROM PUBLIC;
GRANT SELECT,INSERT ON fmv.document_details TO fmv_app;
GRANT UPDATE(doc_type,document_date,date_role,provider,labels,origins,revision,request_id,payload_hash,actor_account_id) ON fmv.document_details TO fmv_app;
CREATE POLICY backend_details_read ON fmv.document_details FOR SELECT TO fmv_app USING(true);
CREATE POLICY backend_details_insert ON fmv.document_details FOR INSERT TO fmv_app WITH CHECK(true);
CREATE POLICY backend_details_update ON fmv.document_details FOR UPDATE TO fmv_app USING(true) WITH CHECK(true);
ALTER TABLE fmv.document_events DROP CONSTRAINT document_events_kind_check;
ALTER TABLE fmv.document_events ADD CONSTRAINT document_events_kind_check CHECK(kind IN ('document.uploaded','document.viewed','document.exported','document.renamed','document.trashed','document.restored','document.extraction_saved','document.metadata_saved','document.clinical_verified','document.clinical_withdrawn','document.diagnosis_confirmed','document.diagnosis_withdrawn','document.medication_confirmed','document.medication_withdrawn','processing.consent_granted','processing.consent_withdrawn','measurement.comparability_confirmed','measurement.comparability_withdrawn','document.details_updated'));
COMMIT;
