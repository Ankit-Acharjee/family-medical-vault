import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { isSaveDocumentDetails } from '@fmv/contracts';
import { isUuid } from '../access/permission.service.js';
import type { PermissionService } from '../access/permission.service.js';
import type { Principal } from '../identity/person.store.js';
import type { DocumentStore } from './document.store.js';
import type { ExtractionService } from './extraction.service.js';

// Descriptive details never move the access category or verify clinical facts.
export class DocumentDetailsService {
  constructor(
    private readonly permissions: PermissionService,
    private readonly extraction: ExtractionService,
    private readonly store: DocumentStore,
  ) {}
  async save(principal: Principal, p: string, d: string, input: unknown) {
    if (!isUuid(p) || !isUuid(d)) throw new NotFoundException();
    const target = { kind: 'document' as const, documentId: d };
    // Resource authority (View and Edit) precedes detailed input validation.
    await this.permissions.require(principal, p, 'view', target);
    await this.permissions.require(principal, p, 'edit', target);
    if (!isSaveDocumentDetails(input)) throw new BadRequestException();
    try {
      const result = await this.store.saveDetails(
        p,
        d,
        input,
        this.extraction.authorize(principal, p, d, true),
      );
      if (result === 'missing') throw new NotFoundException();
      if (result === 'conflict') throw new ConflictException();
      return result;
    } catch (e) {
      if (
        e instanceof NotFoundException ||
        e instanceof ConflictException ||
        e instanceof ServiceUnavailableException
      )
        throw e;
      throw new ServiceUnavailableException();
    }
  }
}
