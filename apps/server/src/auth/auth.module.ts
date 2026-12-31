import { AccessActivityController } from '../activity/access-activity.controller.js';
import { AccessActivityService } from '../activity/access-activity.service.js';
import {
  ProfileActivationController,
  ActivationClaimController,
} from '../identity/profile-activation.controller.js';
import { ProfileActivationService } from '../identity/profile-activation.service.js';
import { ManagedProfilesService } from '../identity/managed-profiles.service.js';
import { EmergencyProfileController } from '../emergency/emergency-profile.controller.js';
import { EmergencyQrService } from '../emergency/emergency-qr.service.js';
import { EmergencyProfileService } from '../emergency/emergency-profile.service.js';
import { RecipientController } from '../sharing/recipient.controller.js';
import { TemporaryLinksService } from '../sharing/temporary-links.service.js';
import { TemporaryLinksController } from '../sharing/temporary-links.controller.js';
import { OriginalExportService } from '../documents/original-export.service.js';
import { OriginalExportController } from '../documents/original-export.controller.js';
import { GroundedSummaryService } from '../summaries/grounded-summary.service.js';
import { GroundedSummaryController } from '../summaries/grounded-summary.controller.js';
import { MedicationReconciliationService } from '../medications/medication-reconciliation.service.js';
import { MedicationReconciliationController } from '../medications/medication-reconciliation.controller.js';
import { ReviewQueueService } from '../documents/review-queue.service.js';
import { ReviewQueueController } from '../documents/review-queue.controller.js';
import { Module } from '@nestjs/common';
import type { DynamicModule } from '@nestjs/common';
import { authConfig } from './auth.config.js';
import { AuthController } from './auth.controller.js';
import { AuthBoundaryGuard } from './auth.http.js';
import { AuthService } from './auth.service.js';
import { PrismaAuthStore } from './auth.store.js';
import { SupabaseProvider } from './supabase.provider.js';
import { PersonStore, PrismaPersonStore } from '../identity/person.store.js';
import { ServiceUnavailableException } from '@nestjs/common';
import { AccessStore, PrismaAccessStore } from '../access/access.store.js';
import { PermissionService } from '../access/permission.service.js';
import { PatientsController } from '../access/patients.controller.js';
import { DocumentsController } from '../documents/documents.controller.js';
import { DocumentsService } from '../documents/documents.service.js';
import {
  DocumentStore,
  PrismaDocumentStore,
} from '../documents/document.store.js';
import {
  UnavailableObjectStore,
  OBJECT_STORE,
} from '../documents/object-store.js';
import type { ObjectStore } from '../documents/object-store.js';
import { R2ObjectStore } from '../documents/r2-object-store.js';
import { storageConfig } from '../documents/storage.config.js';
import { CaregiverController } from '../access/caregiver.controller.js';
import { CaregiverService } from '../access/caregiver.service.js';
import {
  MeasurementComparisonsController,
  MeasurementWorkspaceController,
} from '../measurements/measurement-comparisons.controller.js';
import { ManualReadingsService } from '../measurements/manual-readings.service.js';
import { ManualReadingsController } from '../measurements/manual-readings.controller.js';
import { MeasurementComparisonsService } from '../measurements/measurement-comparisons.service.js';

class DisabledDocumentStore extends DocumentStore {
  async readRelatedDocuments(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async readProcessingConsent(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async writeProcessingConsent(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async readMedicationReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async writeMedicationReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async readDiagnosisReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async writeDiagnosisReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async withdrawClinicalReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async readClinicalHistory(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async readClinicalReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async saveClinicalReview(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  searchExtractions(): never {
    throw new ServiceUnavailableException();
  }
  async readMetadata(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async saveMetadata(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async saveDetails(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async readExtraction(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async saveExtraction(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  asActor(): never {
    throw new ServiceUnavailableException();
  }
  async list(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async categories(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async audit(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async listTrash(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async changeTrash(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async rename(): Promise<never> {
    throw new ServiceUnavailableException();
  }
}

class DisabledPersonStore extends PersonStore {
  async find(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async create(): Promise<never> {
    throw new ServiceUnavailableException();
  }
}
class DisabledAccessStore extends AccessStore {
  async load(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async list(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async document(): Promise<never> {
    throw new ServiceUnavailableException();
  }
  async category(): Promise<never> {
    throw new ServiceUnavailableException();
  }
}

@Module({
  controllers: [
    AccessActivityController,
    AuthController,
    PatientsController,
    DocumentsController,
    CaregiverController,
    MeasurementComparisonsController,
    MeasurementWorkspaceController,
    ManualReadingsController,
    MedicationReconciliationController,
    GroundedSummaryController,
    OriginalExportController,
    TemporaryLinksController,
    RecipientController,
    EmergencyProfileController,
    ProfileActivationController,
    ActivationClaimController,
    ReviewQueueController,
  ],
  providers: [
    {
      provide: AccessActivityService,
      useFactory: () =>
        new AccessActivityService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: ProfileActivationService,
      useFactory: () =>
        new ProfileActivationService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: ManagedProfilesService,
      useFactory: () =>
        new ManagedProfilesService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: EmergencyQrService,
      useFactory: () =>
        new EmergencyQrService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: EmergencyProfileService,
      useFactory: () =>
        new EmergencyProfileService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: TemporaryLinksService,
      inject: [OBJECT_STORE],
      useFactory: (objects: ObjectStore) =>
        new TemporaryLinksService(authConfig()?.databaseUrl ?? null, objects),
    },
    {
      provide: OriginalExportService,
      inject: [DocumentsService],
      useFactory: (documents: DocumentsService) =>
        new OriginalExportService(authConfig()?.databaseUrl ?? null, documents),
    },
    {
      provide: GroundedSummaryService,
      inject: [ManualReadingsService, MedicationReconciliationService],
      useFactory: (
        manual: ManualReadingsService,
        medications: MedicationReconciliationService,
      ) =>
        new GroundedSummaryService(
          authConfig()?.databaseUrl ?? null,
          manual,
          medications,
        ),
    },
    {
      provide: ReviewQueueService,
      useFactory: () =>
        new ReviewQueueService(authConfig()?.databaseUrl ?? null),
    },
    AuthBoundaryGuard,
    {
      provide: MeasurementComparisonsService,
      useFactory: () =>
        new MeasurementComparisonsService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: ManualReadingsService,
      useFactory: () =>
        new ManualReadingsService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: MedicationReconciliationService,
      useFactory: () =>
        new MedicationReconciliationService(authConfig()?.databaseUrl ?? null),
    },
    PermissionService,
    {
      provide: OBJECT_STORE,
      useFactory: () => {
        const config = storageConfig();
        return config
          ? new R2ObjectStore(config)
          : new UnavailableObjectStore();
      },
    },
    {
      provide: CaregiverService,
      useFactory: () => new CaregiverService(authConfig()?.databaseUrl ?? null),
    },
    {
      provide: DocumentStore,
      useFactory: () => {
        const config = authConfig();
        return config
          ? new PrismaDocumentStore(config.databaseUrl)
          : new DisabledDocumentStore();
      },
    },
    {
      provide: DocumentsService,
      inject: [PermissionService, DocumentStore, OBJECT_STORE],
      useFactory: (
        permissions: PermissionService,
        store: DocumentStore,
        objects: ObjectStore,
      ) => new DocumentsService(permissions, store, objects),
    },
    {
      provide: AccessStore,
      useFactory: () => {
        const config = authConfig();
        return config
          ? new PrismaAccessStore(config.databaseUrl)
          : new DisabledAccessStore();
      },
    },
    {
      provide: PersonStore,
      useFactory: () => {
        const config = authConfig();
        return config
          ? new PrismaPersonStore(config.databaseUrl)
          : new DisabledPersonStore();
      },
    },
    {
      provide: AuthService,
      useFactory: () => {
        const config = authConfig();
        return new AuthService(
          config,
          config ? new PrismaAuthStore(config.databaseUrl) : null,
          config ? new SupabaseProvider(config) : null,
        );
      },
    },
  ],
})
export class AuthModule {
  static register(
    auth?: AuthService,
    people?: PersonStore,
    access?: AccessStore,
    documents?: DocumentsService,
  ): DynamicModule {
    return {
      module: AuthModule,
      providers: [
        ...(auth ? [{ provide: AuthService, useValue: auth }] : []),
        ...(people ? [{ provide: PersonStore, useValue: people }] : []),
        ...(access ? [{ provide: AccessStore, useValue: access }] : []),
        ...(documents
          ? [{ provide: DocumentsService, useValue: documents }]
          : []),
      ],
    };
  }
}
