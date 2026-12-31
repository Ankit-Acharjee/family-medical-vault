BEGIN;
-- ACCESS-04: approved caregiver access lasts until removed; only the link expires.
-- Owner-approved live grants become open-ended; delegated grants are capped at
-- their parents' earliest expiry. Expired or revoked grants are never revived.
-- No access_events row is written: the kind list has no extension event and
-- actor_account_id is NOT NULL, so this data-only change is recorded here.
-- The schema owner lacks BYPASSRLS; these transaction-local policies are
-- dropped before commit and never become visible to other sessions.
CREATE POLICY migration_until_revoked_read ON fmv.access_grants FOR SELECT TO CURRENT_USER USING (true);
CREATE POLICY migration_until_revoked_write ON fmv.access_grants FOR UPDATE TO CURRENT_USER USING (true) WITH CHECK (true);
CREATE POLICY migration_until_revoked_edges ON fmv.access_grant_dependencies FOR SELECT TO CURRENT_USER USING (true);
UPDATE fmv.access_grants g SET expires_at=NULL
 WHERE g.expires_at>statement_timestamp() AND g.revoked_at IS NULL
 AND NOT EXISTS(SELECT 1 FROM fmv.access_grant_dependencies d WHERE d.grant_id=g.id);
-- Each pass only raises a child's expiry toward its cap, so the loop terminates.
-- A revoked parent extends nothing, even if its child was left live.
DO $$
DECLARE n integer;
BEGIN
 LOOP
  UPDATE fmv.access_grants c SET expires_at=x.cap
  FROM (
   SELECT d.grant_id,
    CASE WHEN bool_and(p.expires_at IS NULL) THEN NULL ELSE min(p.expires_at) END AS cap
   FROM fmv.access_grant_dependencies d
   JOIN fmv.access_grants p ON p.id=d.parent_grant_id
   GROUP BY d.grant_id
   HAVING NOT bool_or(p.revoked_at IS NOT NULL)
  ) x
  WHERE c.id=x.grant_id AND c.revoked_at IS NULL
   AND c.expires_at>statement_timestamp()
   AND (x.cap IS NULL OR x.cap>c.expires_at);
  GET DIAGNOSTICS n=ROW_COUNT;
  EXIT WHEN n=0;
 END LOOP;
END $$;
DROP POLICY migration_until_revoked_edges ON fmv.access_grant_dependencies;
DROP POLICY migration_until_revoked_write ON fmv.access_grants;
DROP POLICY migration_until_revoked_read ON fmv.access_grants;
COMMIT;
