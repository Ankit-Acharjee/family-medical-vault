BEGIN;
-- Rejected capability-token uses, bucketed per minute. Never stores tokens, hashes, IPs or emails.
CREATE TABLE fmv.token_rejections (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 surface text NOT NULL CHECK(surface IN ('caregiver.invitation','profile.activation','temporary.link','emergency.qr','auth.link')),
 reason text NOT NULL CHECK(reason IN ('unknown','expired','revoked','consumed','superseded','not_permitted')),
 target_id uuid,
 patient_id uuid,
 window_start timestamptz(3) NOT NULL CHECK(window_start=date_trunc('minute',window_start)),
 count integer NOT NULL DEFAULT 1 CHECK(count BETWEEN 1 AND 1000000),
 CONSTRAINT token_rejections_key UNIQUE NULLS NOT DISTINCT (surface,reason,target_id,window_start)
);
CREATE INDEX token_rejections_window ON fmv.token_rejections(window_start);
REVOKE ALL ON fmv.token_rejections FROM PUBLIC;
ALTER TABLE fmv.token_rejections ENABLE ROW LEVEL SECURITY;
ALTER TABLE fmv.token_rejections FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT(surface,reason,target_id,patient_id,window_start) ON fmv.token_rejections TO fmv_app;
GRANT UPDATE(count) ON fmv.token_rejections TO fmv_app;
CREATE POLICY backend_token_rejection_select ON fmv.token_rejections FOR SELECT TO fmv_app USING(true);
CREATE POLICY backend_token_rejection_insert ON fmv.token_rejections FOR INSERT TO fmv_app WITH CHECK(true);
CREATE POLICY backend_token_rejection_update ON fmv.token_rejections FOR UPDATE TO fmv_app USING(true) WITH CHECK(true);
COMMIT;
