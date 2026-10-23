/**
 * Canonical Types Index for DanzaJuez PRO / App-de-Calificaciones
 *
 * Exposes the unified type surface reconciling domain entities, scoring calculations,
 * persistence models, and import/export contracts.
 */

export type {
  CompetitionProfile,
  Competition,
  CompetitionEdition,
  EditionStatus,
  ConfigurableParticipantType,
  Ruleset,
  RulesetVersion,
  ScoringScaleConfig,
  PenaltyPolicyConfig,
  PenaltyDefinition,
  Rubric,
  RubricCriterion,
  CriteriaAggregationMethod,
  JudgePanelAggregationMethod,
  PenaltyDeductionMethod,
  PenaltyApplicationPolicy,
  PenaltyAuthorizationConfig,
  Round,
  RoundType,
  RoundStatus,
  RoundSnapshot,
  RoundJudgePanel,
  QuorumMode,
  QuorumRequirement,
  MinimumCountQuorumRequirement,
  PercentageQuorumRequirement,
  BothRequiredQuorumRequirement,
  Participant,
  ParticipantRoundStatus,
  ParticipantRegistration,
  DomainUserRole,
  DomainUser,
  Subcategory,
  AuditActionType,
  AuditLogEntry,
  DeliberationSession,
  DismissedDebateAlert,
  DancerRoundResult,
  RoundResult,
  TieDetection,
  TieStatus,
  TieResolutionMethod,
  CompetitionStatus,
  RulesetStatus,
  RulesetVersionStatus,
  DomainValidationResult,
  CreateCompetitionPayload,
  UpdateCompetitionPayload,
  CreateEditionPayload,
  UpdateEditionPayload,
  CreateRulesetPayload,
  UpdateRulesetPayload,
  CreateRulesetVersionPayload,
  UpdateRulesetVersionPayload,
  CreateRubricPayload,
  UpdateRubricPayload,
  CreateRubricCriterionPayload,
  UpdateRubricCriterionPayload,
} from './domain.ts';

export * from './scoring.ts';
export * from './exportContracts.ts';
export * from './importContracts.ts';
export * from '../services/competitionEngine.ts';
export * from '../services/rubricCriteriaEngine.ts';

