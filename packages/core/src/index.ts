export {
  getDefaultWorkspaceScopes,
  membershipRoleSchema,
  privilegedRoleSchema,
  roleSchema,
  workspaceAssignmentSchema,
  workspaceScopeSchema,
  workspaceScopesSchema,
} from "./roles.ts";
export type { MembershipRole, Role, WorkspaceScope } from "./roles.ts";

export {
  compareVaultSearchResults,
  matchesVaultSearchResponse,
  vaultSearchLimits,
  vaultSearchRequestSchema,
  vaultSearchResponseSchema,
} from "./vault-search.ts";
export type { VaultSearchResult } from "./vault-search.ts";

export { canViewPrivileged, roleViewSchema } from "./role-views.ts";
export type { RoleView } from "./role-views.ts";

export { getEquityPermissions } from "./equity-permissions.ts";
export type { EquityPermissions } from "./equity-permissions.ts";

export {
  getInvitationStatus,
  invitationAssignmentSchema,
  invitationSchema,
} from "./invitations.ts";
export type {
  Invitation,
  InvitationAssignment,
  InvitationStatus,
} from "./invitations.ts";

export {
  civilDateSchema,
  companyProfileInputSchema,
  companyProfileSchema,
  documentVersionReferenceSchema,
  jurisdictionSchema,
  organizationInputSchema,
  organizationSchema,
  personInputSchema,
  personSchema,
  registeredAgentReferenceSchema,
  roleHeldInputSchema,
  roleHeldSchema,
  stockClassReferenceSchema,
} from "./company-record.ts";
export type {
  CompanyProfile,
  CompanyProfileInput,
  Organization,
  OrganizationInput,
  Person,
  PersonInput,
  RoleHeld,
  RoleHeldInput,
  StockClassReference,
} from "./company-record.ts";

export { recordEventPayloadSchema } from "./record-events.ts";
export type { RecordEventPayload } from "./record-events.ts";

export {
  appointmentCoversDate,
  companyRecordHistoryEventKinds,
  replayCompanyRecordHistory,
} from "./company-history.ts";
export type {
  CompanyRecordHistory,
  CompanyRecordHistoryEvent,
} from "./company-history.ts";

export { replayVaultHistory, vaultHistoryEventKinds } from "./vault-history.ts";
export type {
  VaultDocumentHistoryState,
  VaultHistory,
  VaultHistoryEvent,
  VaultVersionHistory,
} from "./vault-history.ts";

export {
  decideRequestSchema,
  decideResponseSchema,
  hasValidDecideAction,
  hasValidReviewState,
  matchesDecideResponse,
  matchesReviewResponse,
  reviewRequestSchema,
  reviewResponseSchema,
} from "./term-review.ts";
export type {
  DecideRequest,
  DecideResponse,
  ReviewDecision,
  ReviewProposal,
  ReviewRequest,
  ReviewResponse,
} from "./term-review.ts";

export {
  equityCommandSchema,
  equityResponseSchema,
  equitySubmissionSha256,
  equityWireLimits,
  matchesEquityCommandContext,
  matchesEquityResponse,
  parseEquityCommand,
  parseEquityResponse,
} from "./equity-wire.ts";
export type {
  EquityCommand,
  EquityCommandContext,
  EquityResponse,
} from "./equity-wire.ts";

export {
  agentAuthoritySchema,
  agentRunRequestSchema,
  agentToolCallSchema,
  agentToolCatalog,
  deriveAgentRunGrant,
  parseAgentClosureSelection,
  parseAgentToolCall,
} from "./agent-grants.ts";
export type {
  AgentAuthority,
  AgentClosureSelection,
  AgentRunGrant,
  AgentRunRequest,
  AgentToolCall,
  AgentToolName,
} from "./agent-grants.ts";

export {
  agentWireLimits,
  matchesAgentBinding,
  projectLedgerWireSubjectLabel,
  projectVaultWireEvidence,
} from "./agent-wire/schemas.ts";
export type { AgentWireEvent, AgentWireRequest } from "./agent-wire/schemas.ts";
export {
  AgentWireStreamError,
  encodeAgentFrame,
  encodeAgentRequest,
  parseAgentRequest,
  readAgentStream,
} from "./agent-wire/transport.ts";

export {
  agentHistoryDetailSchema,
  agentHistoryRequestSchema,
  agentHistoryResponseSchema,
} from "./agent-history.ts";
export type {
  AgentHistoryDetail,
  AgentHistoryRequest,
  AgentHistoryResponse,
} from "./agent-history.ts";
export {
  agentHistoryLimits,
  agentHistoryPath,
  encodeAgentHistoryRequest,
  encodeAgentHistoryResponse,
  parseAgentHistoryRequest,
  parseAgentHistoryResponse,
} from "./agent-history-transport.ts";
