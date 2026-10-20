/**
 * Contratos compartidos para el Centro de Importación de Registros (UX-007).
 *
 * Define las estructuras de datos, tipos de validación, mapeo y resolución
 * de duplicados para la ingesta masiva de participantes y bailarines.
 */

import { Category, Dancer } from './scoring';

export type SupportedImportFormat = 'xlsx' | 'xls' | 'csv' | 'tsv' | 'json' | 'docx' | 'text';

export type SystemTargetField = 'bibNumber' | 'name' | 'category' | 'modality' | 'studio';

export interface ColumnMappingConfig {
  bibKey?: string;
  nameKey: string;
  catKey: string;
  modKey: string;
  studioKey?: string;
}

export type ImportRowSeverity = 'error' | 'warning' | 'info';

export type ImportRowStatus = 'valid' | 'warning' | 'invalid' | 'duplicate';

export type DuplicateResolutionAction = 'skip' | 'update' | 'error';

export interface ImportIssue {
  code: string;
  field?: SystemTargetField | 'general';
  severity: ImportRowSeverity;
  message: string;
  blocking: boolean;
}

export interface RawImportRow {
  bibNumber: string;
  name: string;
  category: string;
  modality: string;
  studio: string;
  raw: Record<string, string>;
}

export interface ValidatedImportRow {
  rowNumber: number;
  originalRow: RawImportRow;
  name: string;
  bibNumber?: string;
  categoryName: string;
  modalityName: string;
  studioOrCountry?: string;
  matchedCategoryId?: string;
  matchedModalityId?: string;
  isNewCategory: boolean;
  isNewModality: boolean;
  usesBibNumber: boolean;
  issues: ImportIssue[];
  status: ImportRowStatus;
  duplicateOfDancerId?: string;
  duplicateResolution: DuplicateResolutionAction;
}

export interface ImportValidationSummary {
  totalRows: number;
  validCount: number;
  warningCount: number;
  invalidCount: number;
  duplicateCount: number;
  canProceed: boolean;
}

export interface SheetMetadata {
  name: string;
  rowCount: number;
  previewHeaders: string[];
}

export interface ImportInspectionResult {
  format: SupportedImportFormat;
  fileName: string;
  fileSizeBytes: number;
  sheets?: SheetMetadata[];
  activeSheet?: string;
  detectedDelimiter?: string;
  headers: string[];
  suggestedMapping: ColumnMappingConfig;
  mappingConfidence: Record<SystemTargetField, 'auto' | 'manual' | 'unmapped'>;
  sampleRows: Record<string, string>[];
}

export interface BatchImportRequestPayload {
  newDancers: Omit<Dancer, 'id'>[];
  newCategories?: Category[];
  updateDancers?: Array<Partial<Dancer> & { id: string }>;
}

export interface BatchImportResult {
  success: boolean;
  count: number;
  version: number;
  createdDancersCount: number;
  updatedDancersCount?: number;
  createdCategoriesCount?: number;
  auditEntryId?: string;
}
