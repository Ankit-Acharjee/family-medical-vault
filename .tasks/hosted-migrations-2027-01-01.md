# Hosted development migrations: 1 January 2027

The user approved this on 1 January 2027 ("apply the migrations"). The target was dedicated development project `nyjkrcznezyrgntwvpjj`, schema `fmv`, verify-full TLS, using the migration-owner credential. The runtime `fmv_app` role was not used.

**Preflight (read-only)**
- 36 migrations were applied. Exactly these 5 were pending: 20261231000100_caregiver_grants_until_revoked, 000200_token_rejections, 000300_document_details, 000400_review_backlog, 000500_restore_evidence_capture.
- Prisma reported no checksum drift.
- Row counts: 2 access grants (0 live), 3 persons, 3 temporary links, 3 restore-ledger events.

**Apply**
- `prisma migrate deploy` applied all 5 successfully.

**Postflight (read-only)**
- 41 migrations are applied, none unfinished or rolled back.
- Grants, persons and links counts are unchanged.
- The restore ledger went from 3 to 15 rows. This is expected: 000500 backfills trash, grant-revocation and QR-revocation evidence.
- The new tables document_details, document_review_backlog and token_rejections all have RLS enabled and forced. fmv_app can SELECT them but has no DELETE.
- document_events_kind_check lists 20 kinds, including document.details_updated.

No record contents, credentials or connection strings were printed or stored.
