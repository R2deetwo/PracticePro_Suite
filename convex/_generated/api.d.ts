/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as addonCatalog from "../addonCatalog.js";
import type * as agentDirectory from "../agentDirectory.js";
import type * as agentExecution from "../agentExecution.js";
import type * as agentImprovement from "../agentImprovement.js";
import type * as agentSystemShared from "../agentSystemShared.js";
import type * as ai from "../ai.js";
import type * as aiAudit from "../aiAudit.js";
import type * as aiModels from "../aiModels.js";
import type * as alox from "../alox.js";
import type * as analytics from "../analytics.js";
import type * as applications from "../applications.js";
import type * as atrs from "../atrs.js";
import type * as atrsNode from "../atrsNode.js";
import type * as authHelpers from "../authHelpers.js";
import type * as authUtils from "../authUtils.js";
import type * as authorityLibrary from "../authorityLibrary.js";
import type * as automationDocuments from "../automationDocuments.js";
import type * as automationEngine from "../automationEngine.js";
import type * as automationRules from "../automationRules.js";
import type * as backfillDocumentFiles from "../backfillDocumentFiles.js";
import type * as backfillDocumentFilesInternal from "../backfillDocumentFilesInternal.js";
import type * as backups from "../backups.js";
import type * as backupsNode from "../backupsNode.js";
import type * as brainIngestion from "../brainIngestion.js";
import type * as broadcasts from "../broadcasts.js";
import type * as callerAuth from "../callerAuth.js";
import type * as capacity from "../capacity.js";
import type * as chargeTypes from "../chargeTypes.js";
import type * as codeVerification from "../codeVerification.js";
import type * as communications from "../communications.js";
import type * as conflictCheck from "../conflictCheck.js";
import type * as contactIntegrity from "../contactIntegrity.js";
import type * as conversationMemory from "../conversationMemory.js";
import type * as courtOrderExtraction from "../courtOrderExtraction.js";
import type * as courtOrders from "../courtOrders.js";
import type * as crons from "../crons.js";
import type * as debug_env from "../debug_env.js";
import type * as documentsIntegrity from "../documentsIntegrity.js";
import type * as drafting from "../drafting.js";
import type * as dunning from "../dunning.js";
import type * as emailBranding from "../emailBranding.js";
import type * as emailE2ETest from "../emailE2ETest.js";
import type * as embeddings from "../embeddings.js";
import type * as estateCommunity from "../estateCommunity.js";
import type * as estateOperations from "../estateOperations.js";
import type * as feedback from "../feedback.js";
import type * as fees from "../fees.js";
import type * as financialIntegrity from "../financialIntegrity.js";
import type * as financialReporting from "../financialReporting.js";
import type * as founderMetrics from "../founderMetrics.js";
import type * as founderNotifications from "../founderNotifications.js";
import type * as gatehouseAccounts from "../gatehouseAccounts.js";
import type * as http from "../http.js";
import type * as impersonation from "../impersonation.js";
import type * as indexer from "../indexer.js";
import type * as invoiceFence from "../invoiceFence.js";
import type * as invoiceFinancials from "../invoiceFinancials.js";
import type * as invoiceNumbering from "../invoiceNumbering.js";
import type * as knowledgeSystem from "../knowledgeSystem.js";
import type * as landingChat from "../landingChat.js";
import type * as leadConversion from "../leadConversion.js";
import type * as legal_audit from "../legal/audit.js";
import type * as legal_coreInstruments from "../legal/coreInstruments.js";
import type * as legal_currency from "../legal/currency.js";
import type * as legal_embed from "../legal/embed.js";
import type * as legal_engine from "../legal/engine.js";
import type * as legal_ingest from "../legal/ingest.js";
import type * as legal_queue from "../legal/queue.js";
import type * as legal_search from "../legal/search.js";
import type * as legal_seedCoreInstruments from "../legal/seedCoreInstruments.js";
import type * as legal_shared from "../legal/shared.js";
import type * as legal_worker from "../legal/worker.js";
import type * as legalCorpus from "../legalCorpus.js";
import type * as legalCourtReminderLogic from "../legalCourtReminderLogic.js";
import type * as legalKnowledge from "../legalKnowledge.js";
import type * as legalRepo from "../legalRepo.js";
import type * as litigationParties from "../litigationParties.js";
import type * as litigationPartyContract from "../litigationPartyContract.js";
import type * as matterLifecycle from "../matterLifecycle.js";
import type * as matterOrchestration from "../matterOrchestration.js";
import type * as matterVisibility from "../matterVisibility.js";
import type * as migrations from "../migrations.js";
import type * as moneyUtils from "../moneyUtils.js";
import type * as myFunctions from "../myFunctions.js";
import type * as ngPhone from "../ngPhone.js";
import type * as noteDictation from "../noteDictation.js";
import type * as observability from "../observability.js";
import type * as payments from "../payments.js";
import type * as paystack from "../paystack.js";
import type * as planCatalog from "../planCatalog.js";
import type * as planResolution from "../planResolution.js";
import type * as portability from "../portability.js";
import type * as portalSecurity from "../portalSecurity.js";
import type * as portals from "../portals.js";
import type * as practiceNotes from "../practiceNotes.js";
import type * as proactive from "../proactive.js";
import type * as proceedings from "../proceedings.js";
import type * as propertyRelationships from "../propertyRelationships.js";
import type * as pushNotifications from "../pushNotifications.js";
import type * as pushNotificationsNode from "../pushNotificationsNode.js";
import type * as pushReplyAuth from "../pushReplyAuth.js";
import type * as queryMetrics from "../queryMetrics.js";
import type * as receipts from "../receipts.js";
import type * as reconciliationWorkflow from "../reconciliationWorkflow.js";
import type * as refunds from "../refunds.js";
import type * as reminderChannels from "../reminderChannels.js";
import type * as reminderUtils from "../reminderUtils.js";
import type * as retainerBilling from "../retainerBilling.js";
import type * as round54LiveTest from "../round54LiveTest.js";
import type * as salesInquiries from "../salesInquiries.js";
import type * as search from "../search.js";
import type * as secureRandom from "../secureRandom.js";
import type * as securityHelpers from "../securityHelpers.js";
import type * as seedLegalKnowledge from "../seedLegalKnowledge.js";
import type * as seedLegalRepo from "../seedLegalRepo.js";
import type * as seedSentry from "../seedSentry.js";
import type * as seedVmsPersonas from "../seedVmsPersonas.js";
import type * as sentry from "../sentry.js";
import type * as sentryDirectory from "../sentryDirectory.js";
import type * as sentryExternalSync from "../sentryExternalSync.js";
import type * as sentryOnboarding from "../sentryOnboarding.js";
import type * as sentryPlanBilling from "../sentryPlanBilling.js";
import type * as sentryPortal from "../sentryPortal.js";
import type * as sentryPortalCore from "../sentryPortalCore.js";
import type * as sentryPrivacy from "../sentryPrivacy.js";
import type * as sentryRequests from "../sentryRequests.js";
import type * as sentrySyncSecurity from "../sentrySyncSecurity.js";
import type * as sentryTiers from "../sentryTiers.js";
import type * as sentryWebhook from "../sentryWebhook.js";
import type * as serviceChargePlans from "../serviceChargePlans.js";
import type * as sessions from "../sessions.js";
import type * as sha256 from "../sha256.js";
import type * as shortlet_guards from "../shortlet/guards.js";
import type * as shortlet_nights from "../shortlet/nights.js";
import type * as shortlet_pricing from "../shortlet/pricing.js";
import type * as shortletAvailability from "../shortletAvailability.js";
import type * as shortletConsole from "../shortletConsole.js";
import type * as shortletEvents from "../shortletEvents.js";
import type * as shortletGuests from "../shortletGuests.js";
import type * as shortletHolds from "../shortletHolds.js";
import type * as shortletListings from "../shortletListings.js";
import type * as shortletOps from "../shortletOps.js";
import type * as shortletPayments from "../shortletPayments.js";
import type * as shortletPortal from "../shortletPortal.js";
import type * as shortletPublicBooking from "../shortletPublicBooking.js";
import type * as shortletReports from "../shortletReports.js";
import type * as shortletReservations from "../shortletReservations.js";
import type * as shortletServices from "../shortletServices.js";
import type * as shortletStatements from "../shortletStatements.js";
import type * as shortletTiers from "../shortletTiers.js";
import type * as skillDirectory from "../skillDirectory.js";
import type * as taxCompliance from "../taxCompliance.js";
import type * as taxComplianceEngine from "../taxComplianceEngine.js";
import type * as tenancyLifecycle from "../tenancyLifecycle.js";
import type * as tenancyReconciliation from "../tenancyReconciliation.js";
import type * as tierLimits from "../tierLimits.js";
import type * as trustAccount from "../trustAccount.js";
import type * as unitLookup from "../unitLookup.js";
import type * as userResolution from "../userResolution.js";
import type * as visitorManagement from "../visitorManagement.js";
import type * as voiceCapture from "../voiceCapture.js";
import type * as voiceCaptureInternal from "../voiceCaptureInternal.js";
import type * as voiceTools from "../voiceTools.js";
import type * as voxSessions from "../voxSessions.js";
import type * as voxSessionsInternal from "../voxSessionsInternal.js";
import type * as wallets from "../wallets.js";
import type * as webFetch from "../webFetch.js";
import type * as whatsappDiagnostics from "../whatsappDiagnostics.js";
import type * as whatsappOptIn from "../whatsappOptIn.js";
import type * as whatsappProvider from "../whatsappProvider.js";
import type * as whatsappTemplateRegistry from "../whatsappTemplateRegistry.js";
import type * as whatsappTemplates from "../whatsappTemplates.js";
import type * as whtLedger from "../whtLedger.js";
import type * as woosh from "../woosh.js";
import type * as wooshGatehouse from "../wooshGatehouse.js";
import type * as workflowEvents from "../workflowEvents.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  addonCatalog: typeof addonCatalog;
  agentDirectory: typeof agentDirectory;
  agentExecution: typeof agentExecution;
  agentImprovement: typeof agentImprovement;
  agentSystemShared: typeof agentSystemShared;
  ai: typeof ai;
  aiAudit: typeof aiAudit;
  aiModels: typeof aiModels;
  alox: typeof alox;
  analytics: typeof analytics;
  applications: typeof applications;
  atrs: typeof atrs;
  atrsNode: typeof atrsNode;
  authHelpers: typeof authHelpers;
  authUtils: typeof authUtils;
  authorityLibrary: typeof authorityLibrary;
  automationDocuments: typeof automationDocuments;
  automationEngine: typeof automationEngine;
  automationRules: typeof automationRules;
  backfillDocumentFiles: typeof backfillDocumentFiles;
  backfillDocumentFilesInternal: typeof backfillDocumentFilesInternal;
  backups: typeof backups;
  backupsNode: typeof backupsNode;
  brainIngestion: typeof brainIngestion;
  broadcasts: typeof broadcasts;
  callerAuth: typeof callerAuth;
  capacity: typeof capacity;
  chargeTypes: typeof chargeTypes;
  codeVerification: typeof codeVerification;
  communications: typeof communications;
  conflictCheck: typeof conflictCheck;
  contactIntegrity: typeof contactIntegrity;
  conversationMemory: typeof conversationMemory;
  courtOrderExtraction: typeof courtOrderExtraction;
  courtOrders: typeof courtOrders;
  crons: typeof crons;
  debug_env: typeof debug_env;
  documentsIntegrity: typeof documentsIntegrity;
  drafting: typeof drafting;
  dunning: typeof dunning;
  emailBranding: typeof emailBranding;
  emailE2ETest: typeof emailE2ETest;
  embeddings: typeof embeddings;
  estateCommunity: typeof estateCommunity;
  estateOperations: typeof estateOperations;
  feedback: typeof feedback;
  fees: typeof fees;
  financialIntegrity: typeof financialIntegrity;
  financialReporting: typeof financialReporting;
  founderMetrics: typeof founderMetrics;
  founderNotifications: typeof founderNotifications;
  gatehouseAccounts: typeof gatehouseAccounts;
  http: typeof http;
  impersonation: typeof impersonation;
  indexer: typeof indexer;
  invoiceFence: typeof invoiceFence;
  invoiceFinancials: typeof invoiceFinancials;
  invoiceNumbering: typeof invoiceNumbering;
  knowledgeSystem: typeof knowledgeSystem;
  landingChat: typeof landingChat;
  leadConversion: typeof leadConversion;
  "legal/audit": typeof legal_audit;
  "legal/coreInstruments": typeof legal_coreInstruments;
  "legal/currency": typeof legal_currency;
  "legal/embed": typeof legal_embed;
  "legal/engine": typeof legal_engine;
  "legal/ingest": typeof legal_ingest;
  "legal/queue": typeof legal_queue;
  "legal/search": typeof legal_search;
  "legal/seedCoreInstruments": typeof legal_seedCoreInstruments;
  "legal/shared": typeof legal_shared;
  "legal/worker": typeof legal_worker;
  legalCorpus: typeof legalCorpus;
  legalCourtReminderLogic: typeof legalCourtReminderLogic;
  legalKnowledge: typeof legalKnowledge;
  legalRepo: typeof legalRepo;
  litigationParties: typeof litigationParties;
  litigationPartyContract: typeof litigationPartyContract;
  matterLifecycle: typeof matterLifecycle;
  matterOrchestration: typeof matterOrchestration;
  matterVisibility: typeof matterVisibility;
  migrations: typeof migrations;
  moneyUtils: typeof moneyUtils;
  myFunctions: typeof myFunctions;
  ngPhone: typeof ngPhone;
  noteDictation: typeof noteDictation;
  observability: typeof observability;
  payments: typeof payments;
  paystack: typeof paystack;
  planCatalog: typeof planCatalog;
  planResolution: typeof planResolution;
  portability: typeof portability;
  portalSecurity: typeof portalSecurity;
  portals: typeof portals;
  practiceNotes: typeof practiceNotes;
  proactive: typeof proactive;
  proceedings: typeof proceedings;
  propertyRelationships: typeof propertyRelationships;
  pushNotifications: typeof pushNotifications;
  pushNotificationsNode: typeof pushNotificationsNode;
  pushReplyAuth: typeof pushReplyAuth;
  queryMetrics: typeof queryMetrics;
  receipts: typeof receipts;
  reconciliationWorkflow: typeof reconciliationWorkflow;
  refunds: typeof refunds;
  reminderChannels: typeof reminderChannels;
  reminderUtils: typeof reminderUtils;
  retainerBilling: typeof retainerBilling;
  round54LiveTest: typeof round54LiveTest;
  salesInquiries: typeof salesInquiries;
  search: typeof search;
  secureRandom: typeof secureRandom;
  securityHelpers: typeof securityHelpers;
  seedLegalKnowledge: typeof seedLegalKnowledge;
  seedLegalRepo: typeof seedLegalRepo;
  seedSentry: typeof seedSentry;
  seedVmsPersonas: typeof seedVmsPersonas;
  sentry: typeof sentry;
  sentryDirectory: typeof sentryDirectory;
  sentryExternalSync: typeof sentryExternalSync;
  sentryOnboarding: typeof sentryOnboarding;
  sentryPlanBilling: typeof sentryPlanBilling;
  sentryPortal: typeof sentryPortal;
  sentryPortalCore: typeof sentryPortalCore;
  sentryPrivacy: typeof sentryPrivacy;
  sentryRequests: typeof sentryRequests;
  sentrySyncSecurity: typeof sentrySyncSecurity;
  sentryTiers: typeof sentryTiers;
  sentryWebhook: typeof sentryWebhook;
  serviceChargePlans: typeof serviceChargePlans;
  sessions: typeof sessions;
  sha256: typeof sha256;
  "shortlet/guards": typeof shortlet_guards;
  "shortlet/nights": typeof shortlet_nights;
  "shortlet/pricing": typeof shortlet_pricing;
  shortletAvailability: typeof shortletAvailability;
  shortletConsole: typeof shortletConsole;
  shortletEvents: typeof shortletEvents;
  shortletGuests: typeof shortletGuests;
  shortletHolds: typeof shortletHolds;
  shortletListings: typeof shortletListings;
  shortletOps: typeof shortletOps;
  shortletPayments: typeof shortletPayments;
  shortletPortal: typeof shortletPortal;
  shortletPublicBooking: typeof shortletPublicBooking;
  shortletReports: typeof shortletReports;
  shortletReservations: typeof shortletReservations;
  shortletServices: typeof shortletServices;
  shortletStatements: typeof shortletStatements;
  shortletTiers: typeof shortletTiers;
  skillDirectory: typeof skillDirectory;
  taxCompliance: typeof taxCompliance;
  taxComplianceEngine: typeof taxComplianceEngine;
  tenancyLifecycle: typeof tenancyLifecycle;
  tenancyReconciliation: typeof tenancyReconciliation;
  tierLimits: typeof tierLimits;
  trustAccount: typeof trustAccount;
  unitLookup: typeof unitLookup;
  userResolution: typeof userResolution;
  visitorManagement: typeof visitorManagement;
  voiceCapture: typeof voiceCapture;
  voiceCaptureInternal: typeof voiceCaptureInternal;
  voiceTools: typeof voiceTools;
  voxSessions: typeof voxSessions;
  voxSessionsInternal: typeof voxSessionsInternal;
  wallets: typeof wallets;
  webFetch: typeof webFetch;
  whatsappDiagnostics: typeof whatsappDiagnostics;
  whatsappOptIn: typeof whatsappOptIn;
  whatsappProvider: typeof whatsappProvider;
  whatsappTemplateRegistry: typeof whatsappTemplateRegistry;
  whatsappTemplates: typeof whatsappTemplates;
  whtLedger: typeof whtLedger;
  woosh: typeof woosh;
  wooshGatehouse: typeof wooshGatehouse;
  workflowEvents: typeof workflowEvents;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
