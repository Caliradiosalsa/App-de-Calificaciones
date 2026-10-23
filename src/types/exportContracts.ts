/**
 * Contratos y estructuras compartidas para Importación y Exportación (FOUNDATION-001)
 *
 * Desacopla la lógica de presentación y persistencia de las exportaciones oficiales
 * (CSV, XLSX, futuros reportes PDF y DOCX) evitando que los exportadores recalculen
 * resultados o inventen dorsales de forma independiente.
 */

import type { RoundType } from './domain.ts';

export interface ExportContext {
  generatedAt: string;
  competitionName?: string;
  categoryName?: string;
  modalityName?: string;
  roundId?: string;
  roundName?: string;
  roundType?: RoundType;
  usesBibNumber: boolean;
  minScore: number;
  maxScore: number;
  decimals: number;
  maxPenalty?: number;
}

export interface ExportParticipantResultRecord {
  rank: number;
  rankDisplay: string;
  participantId: string;
  bibNumber?: string | null;
  name: string;
  studioOrCountry?: string;
  categoryName: string;
  modalityName: string;
  roundId?: string;
  roundName?: string;
  judgeCount: number;
  totalAccumulated: number;
  totalPenalties: number;
  finalNetScore: number;
  isPodium: boolean;
  isRecognition: boolean;
  isTied: boolean;
  didNotShow: boolean;
  awardLabel?: string;
}

export interface ExportScoreAuditRecord {
  scoreId: string;
  timestampIso: string;
  categoryName: string;
  modalityName: string;
  judgeId: string;
  judgeName: string;
  participantId: string;
  bibNumber?: string | null;
  participantName: string;
  criteriaTotal: number;
  penalty: number;
  penaltyReason?: string;
  finalScore: number;
  isAbsent: boolean;
  revision?: number;
}

export interface ExportPenaltyRecord {
  scoreId: string;
  timestampIso: string;
  categoryName: string;
  modalityName: string;
  judgeId: string;
  judgeName: string;
  participantId: string;
  bibNumber?: string | null;
  participantName: string;
  studioOrCountry?: string;
  penalty: number;
  penaltyReason: string;
  criteriaTotal: number;
  netScore: number;
}

export interface ExportColumn<T> {
  id: string;
  header: string;
  value: (row: T, ctx: ExportContext) => string | number | null | undefined;
  include?: (ctx: ExportContext) => boolean;
  align?: 'left' | 'right' | 'center';
}

export interface ExportTable<T> {
  id: string;
  title: string;
  sheetName: string;
  columns: ExportColumn<T>[];
  rows: T[];
  context: ExportContext;
}

export type ExportFormat = 'csv' | 'xlsx' | 'json' | 'html' | 'print';

export type ExportScope = 'competition' | 'category' | 'modality';

export interface ExportOptions {
  includeJudgeBreakdown?: boolean;
  includePenaltiesDetail?: boolean;
  includeDidNotShow?: boolean;
  applyTieResolutions?: boolean;
  csvDelimiter?: string;
}

export interface OfficialJsonParticipantResult {
  rank: number;
  rankDisplay: string;
  awardLabel?: string;
  participant: {
    id: string;
    name: string;
    bibNumber?: string | null;
    studioOrCountry?: string;
    categoryName: string;
    modalityName: string;
  };
  scores: {
    criteriaAccumulated: number;
    totalPenalties: number;
    finalNetScore: number;
    judgeCount: number;
  };
  status: {
    isPodium: boolean;
    isRecognition: boolean;
    isTied: boolean;
    didNotShow: boolean;
  };
  judgeBreakdown?: {
    judgeId: string;
    judgeName: string;
    criteriaTotal: number;
    penalty: number;
    penaltyReason?: string;
    netScore: number;
    didNotShow?: boolean;
  }[];
}

export interface OfficialJsonExportEnvelope {
  schemaVersion: string;
  generatedAt: string;
  exportedBy?: {
    id: string;
    name: string;
    role: string;
  };
  competition: {
    id?: string;
    name?: string;
    minScore: number;
    maxScore: number;
    maxPenalty: number;
    decimals: number;
    usesBibNumber: boolean;
  };
  scope: {
    type: ExportScope;
    categoryId?: string;
    categoryName?: string;
    modalityId?: string;
    modalityName?: string;
    roundId?: string;
    roundName?: string;
    roundType?: string;
  };
  summary: {
    totalParticipants: number;
    evaluatedCount: number;
    absentCount: number;
    unscoredCount: number;
    tieResolutionApplied: boolean;
  };
  results: OfficialJsonParticipantResult[];
}
