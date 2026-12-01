# EMG-01 public emergency QR — 1 December 2026

User approved owner-only publication of explicitly selected emergency-contact fields, public preview/consent, owner-chosen expiry<=7days, immediate revocation, and invalidation after any source edit. Exclude note, records, clinical inference and Person/account identifiers. Canonical policy recorded in docs/domains/sharing.md.

Astra architecture review: reuse private emergency owner authorization and patient locks; bind consent to exact source revision, selected nonempty values and absolute expiry. Separate publication table/public contract, opaque one-time-displayed token and domain-separated hash; encode only fragment URL. Anonymous same-origin rate-limited POST checks current owner/source revision/expiry/revocation under patient lock; value-free audit. No new provider.

Existing independent restore outbox covers temporary document links, not emergency publication revocation/source-edit invalidation. Local revocation must deny immediately but report restore protection pending; restored QR serving must remain closed until independent evidence covers both. Do not silently expand providers/signing infrastructure or claim restore coverage.

Native Sol prepared ONLY packages/contracts/src/emergency-qr.ts and apps/server/test/emergency-qr-contract.test.mjs. Contracts build and focused6 tests pass; strict field/key closure and nonempty selected values reused from private contract. Index export integrated after supervisor review; contractsbuild/focused6/scopedlint/format pass, Astra review clean. No table/controller/publicroute/UI/dependency installed; this is a contract foundation, not a delivered QR feature.

Pending encoder decision: proposed pinned qrcode-generator@2.0.4, MIT, no runtime dependencies; local rendering only, never external QR services. User asked separately before addition. This gate blocks renderer installation, not schema/service planning. Next implement owner preview/create/list/revoke and narrow recipient contract with real native guards/races/audit rollback, then accessible owner/recipient UI and local encoder after approval. Hosted migrations/deployment remain separately gated.

Supabase was paused for inactivity; user resumed it; separately approved lifecycle migration35 has been applied and read-only postflight verified all35 checksums and restricted grants. No hosted writes performed. Keep original AUTH-07 migration and production old-process drain gate separate from QR migration.
