import type { OnModuleDestroy } from '@nestjs/common';
import { permissionActions } from '@fmv/contracts';
import type {
  PatientSummary,
  PermissionAction,
  PermissionScope,
} from '@fmv/contracts';
import { PrismaClient } from '../generated/prisma/client.js';
import {
  createSharedPrismaClient,
  disconnectSharedPrismaClient,
} from '../common/database-pool.js';
import type { Principal } from '../identity/person.store.js';
import {
  assertActivePrincipal,
  assertActiveState,
  lockActivePrincipal,
} from '../auth/lifecycle.js';

export type StoredGrant = {
  id: string;
  patientId: string;
  granteeAccountId: string;
  actions: PermissionAction[];
  scope: PermissionScope;
  expiresAt: Date | null;
  revokedAt: Date | null;
};
export type AccessSnapshot = {
  accountId: string | null;
  patient: {
    id: string;
    displayName: string;
    ownerAccountId: string | null;
  } | null;
  grants: StoredGrant[];
  now: Date;
  // Present only when load() was asked for a document: read in the same snapshot.
  document?: DocumentAuthority | null;
};
export type DocumentAuthority = {
  id: string;
  patientId: string;
  categoryId: string;
  state: 'pending' | 'ready' | 'failed';
  deletedAt?: Date | null;
};
export abstract class AccessStore {
  abstract load(
    principal: Principal,
    patientId: string,
    documentId?: string,
  ): Promise<AccessSnapshot>;
  abstract list(principal: Principal): Promise<PatientSummary[]>;
  abstract document(documentId: string): Promise<DocumentAuthority | null>;
  abstract category(categoryId: string): Promise<boolean>;
}

type GrantRow = Omit<StoredGrant, 'scope'> & {
  scopeKind: 'patient' | 'category' | 'document';
  categoryId: string | null;
  documentId: string | null;
};
type SnapshotRow = {
  now: Date;
  generation: string | null;
  deactivatedAt: Date | null;
  accountId: string | null;
  patientId: string | null;
  displayName: string | null;
  ownerAccountId: string | null;
  documentId: string | null;
  documentPatientId: string | null;
  documentCategoryId: string | null;
  documentState: DocumentAuthority['state'] | null;
  documentDeletedAt: Date | null;
  grants: (Omit<GrantRow, 'expiresAt' | 'revokedAt'> & {
    expiresAt: string | null;
    revokedAt: string | null;
  })[];
};
function grant(row: GrantRow): StoredGrant {
  const scope: PermissionScope =
    row.scopeKind === 'patient'
      ? { kind: 'patient' }
      : row.scopeKind === 'category'
        ? { kind: 'category', categoryId: row.categoryId! }
        : { kind: 'document', documentId: row.documentId! };
  return {
    id: row.id,
    patientId: row.patientId,
    granteeAccountId: row.granteeAccountId,
    actions: row.actions,
    scope,
    expiresAt: row.expiresAt,
    revokedAt: row.revokedAt,
  };
}

export class PrismaAccessStore extends AccessStore implements OnModuleDestroy {
  private readonly db: PrismaClient;
  constructor(url: string) {
    super();
    this.db = createSharedPrismaClient(url, 'access');
  }
  async load(
    principal: Principal,
    patientId: string,
    documentId?: string,
  ): Promise<AccessSnapshot> {
    // Four round trips (BEGIN, lock, one read, COMMIT) instead of eight: every
    // authorization check runs this, several times per request.
    return this.db.$transaction(
      async (db) => {
        await lockActivePrincipal(db, principal);
        const { issuer, subject } = principal;
        const [row] = await db.$queryRaw<SnapshotRow[]>`
        SELECT statement_timestamp() AS now,
          l.generation::text AS generation, l.deactivated_at AS "deactivatedAt",
          a.id AS "accountId",
          p.id AS "patientId", p.display_name AS "displayName", p.owner_account_id AS "ownerAccountId",
          d.id AS "documentId", d.patient_id AS "documentPatientId", d.category_id AS "documentCategoryId",
          d.state AS "documentState", d.deleted_at AS "documentDeletedAt",
          COALESCE((SELECT json_agg(json_build_object(
              'id', g.id, 'patientId', g.patient_id, 'granteeAccountId', g.grantee_account_id,
              'actions', g.actions, 'scopeKind', g.scope_kind, 'categoryId', g.category_id,
              'documentId', g.document_id, 'expiresAt', g.expires_at, 'revokedAt', g.revoked_at))
            FROM fmv.access_grants g
            WHERE g.patient_id = ${patientId}::uuid AND g.grantee_account_id = a.id), '[]'::json) AS grants
        FROM (SELECT 1) AS one
        LEFT JOIN fmv.auth_lifecycle l ON l.issuer = ${issuer} AND l.subject = ${subject}
        LEFT JOIN fmv.app_accounts a ON a.issuer = ${issuer} AND a.subject = ${subject}
        LEFT JOIN fmv.persons p ON p.id = ${patientId}::uuid
        LEFT JOIN fmv.documents d ON d.id = ${documentId ?? null}::uuid`;
        assertActiveState(principal, {
          generation: row!.generation ?? '0',
          deactivatedAt: row!.deactivatedAt,
        });
        const grants = row!.accountId
          ? row!.grants.map((g) =>
              grant({
                ...g,
                expiresAt: g.expiresAt === null ? null : new Date(g.expiresAt),
                revokedAt: g.revokedAt === null ? null : new Date(g.revokedAt),
              }),
            )
          : [];
        return {
          accountId: row!.accountId,
          patient: row!.patientId
            ? {
                id: row!.patientId,
                displayName: row!.displayName!,
                ownerAccountId: row!.ownerAccountId,
              }
            : null,
          grants,
          now: row!.now,
          ...(documentId === undefined
            ? {}
            : {
                document: row!.documentId
                  ? {
                      id: row!.documentId,
                      patientId: row!.documentPatientId!,
                      categoryId: row!.documentCategoryId!,
                      state: row!.documentState!,
                      deletedAt: row!.documentDeletedAt,
                    }
                  : null,
              }),
        };
      },
      { maxWait: 5000, timeout: 5000 },
    );
  }
  async list(principal: Principal): Promise<PatientSummary[]> {
    return this.db.$transaction(
      async (db) => {
        await assertActivePrincipal(db, principal);
        const { issuer, subject } = principal;
        const [account] = await db.$queryRaw<
          { id: string }[]
        >`SELECT id FROM fmv.app_accounts WHERE issuer = ${issuer} AND subject = ${subject}`;
        if (!account) return [];
        const patients = await db.$queryRaw<
          { id: string; displayName: string; ownerAccountId: string | null }[]
        >`
        SELECT p.id, p.display_name AS "displayName", p.owner_account_id AS "ownerAccountId" FROM fmv.persons p
        WHERE p.owner_account_id = ${account.id}::uuid OR EXISTS (
          SELECT 1 FROM fmv.access_grants g WHERE g.patient_id = p.id AND g.grantee_account_id = ${account.id}::uuid
          AND g.revoked_at IS NULL AND (g.expires_at IS NULL OR g.expires_at > statement_timestamp()))
        ORDER BY p.display_name, p.id`;
        const rows = await db.$queryRaw<GrantRow[]>`
        SELECT id, patient_id AS "patientId", grantee_account_id AS "granteeAccountId", actions,
          scope_kind AS "scopeKind", category_id AS "categoryId", document_id AS "documentId",
          expires_at AS "expiresAt", revoked_at AS "revokedAt" FROM fmv.access_grants
        WHERE grantee_account_id = ${account.id}::uuid AND revoked_at IS NULL
          AND (expires_at IS NULL OR expires_at > statement_timestamp())`;
        return patients.flatMap((p) => {
          const own = p.ownerAccountId === account.id;
          const active = rows.filter((g) => g.patientId === p.id).map(grant);
          if (!own && active.length === 0) return [];
          return [
            {
              id: p.id,
              displayName: p.displayName,
              relationship: own ? ('self' as const) : ('caregiver' as const),
              capabilities: own
                ? permissionActions.map((action) => ({
                    action,
                    scope: { kind: 'patient' as const },
                  }))
                : active.flatMap((g) =>
                    g.actions.map((action) => ({ action, scope: g.scope })),
                  ),
            },
          ];
        });
      },
      { maxWait: 5000, timeout: 5000 },
    );
  }
  async document(documentId: string) {
    const rows = await this.db.$queryRaw<
      DocumentAuthority[]
    >`SELECT id, patient_id AS "patientId", category_id AS "categoryId", state, deleted_at AS "deletedAt" FROM fmv.documents WHERE id = ${documentId}::uuid`;
    return rows[0] ?? null;
  }
  async category(categoryId: string) {
    const rows = await this.db.$queryRaw<
      { id: string }[]
    >`SELECT id FROM fmv.document_categories WHERE id = ${categoryId}::uuid`;
    return rows.length === 1;
  }
  async onModuleDestroy() {
    await disconnectSharedPrismaClient(this.db);
  }
}
