BEGIN;
-- Derived cache of unchecked values per document; never used for access decisions.
CREATE TABLE fmv.document_review_backlog (
 document_id UUID PRIMARY KEY,
 patient_id UUID NOT NULL,
 extraction_revision INTEGER NOT NULL CHECK(extraction_revision>0),
 source_sha256 TEXT NOT NULL CHECK(source_sha256 ~ '^[a-f0-9]{64}$'),
 lifecycle_version INTEGER NOT NULL CHECK(lifecycle_version>=0),
 lab_review_revision INTEGER NOT NULL CHECK(lab_review_revision>=0),
 medication_review_revision INTEGER NOT NULL CHECK(medication_review_revision>=0),
 diagnosis_review_revision INTEGER NOT NULL CHECK(diagnosis_review_revision>=0),
 rule_version TEXT NOT NULL CHECK(char_length(rule_version) BETWEEN 1 AND 64),
 lab_pending SMALLINT NOT NULL CHECK(lab_pending BETWEEN 0 AND 20),
 medication_pending SMALLINT NOT NULL CHECK(medication_pending BETWEEN 0 AND 20),
 diagnosis_pending SMALLINT NOT NULL CHECK(diagnosis_pending BETWEEN 0 AND 20),
 set_aside_revision INTEGER NULL CHECK(set_aside_revision IS NULL OR set_aside_revision=extraction_revision),
 set_aside_request_id UUID NULL,
 set_aside_account_id UUID NULL REFERENCES fmv.app_accounts(id) ON DELETE RESTRICT,
 updated_at TIMESTAMPTZ(3) NOT NULL DEFAULT clock_timestamp(),
 CONSTRAINT document_review_backlog_source FOREIGN KEY(patient_id,document_id) REFERENCES fmv.documents(patient_id,id) ON DELETE CASCADE,
 CONSTRAINT document_review_backlog_set_aside CHECK((set_aside_revision IS NULL)=(set_aside_request_id IS NULL) AND (set_aside_revision IS NULL)=(set_aside_account_id IS NULL))
);
CREATE INDEX document_review_backlog_patient ON fmv.document_review_backlog(patient_id,document_id);
ALTER TABLE fmv.document_review_backlog ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.document_review_backlog FORCE ROW LEVEL SECURITY;
REVOKE ALL ON fmv.document_review_backlog FROM PUBLIC;
GRANT SELECT,INSERT ON fmv.document_review_backlog TO fmv_app;
GRANT UPDATE(extraction_revision,source_sha256,lifecycle_version,lab_review_revision,medication_review_revision,diagnosis_review_revision,rule_version,lab_pending,medication_pending,diagnosis_pending,set_aside_revision,set_aside_request_id,set_aside_account_id,updated_at) ON fmv.document_review_backlog TO fmv_app;
CREATE POLICY backend_review_backlog_read ON fmv.document_review_backlog FOR SELECT TO fmv_app USING(true);
CREATE POLICY backend_review_backlog_insert ON fmv.document_review_backlog FOR INSERT TO fmv_app WITH CHECK(true);
CREATE POLICY backend_review_backlog_update ON fmv.document_review_backlog FOR UPDATE TO fmv_app USING(true) WITH CHECK(true);
ALTER TABLE fmv.document_events DROP CONSTRAINT document_events_kind_check;
ALTER TABLE fmv.document_events ADD CONSTRAINT document_events_kind_check CHECK(kind IN ('document.uploaded','document.viewed','document.exported','document.renamed','document.trashed','document.restored','document.extraction_saved','document.metadata_saved','document.clinical_verified','document.clinical_withdrawn','document.diagnosis_confirmed','document.diagnosis_withdrawn','document.medication_confirmed','document.medication_withdrawn','processing.consent_granted','processing.consent_withdrawn','measurement.comparability_confirmed','measurement.comparability_withdrawn','document.details_updated','document.review_set_aside'));
COMMIT;
