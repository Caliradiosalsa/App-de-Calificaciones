/**
 * ¿Autoriza esta resolución de empate el resultado VIGENTE? (Step 3I, AC-3I-19)
 *
 * Autoridad: la validez DERIVADA que calcula el servidor (`round.deliberation
 * .resolutionValid`), porque un registro `active` puede haberse quedado obsoleto por una
 * corrección de notas sin que nadie escriba en él. El `status` persistido sólo cambia en
 * los tres puntos durables, así que usarlo como única señal deja pasar una resolución
 * revocada en la UI y en las actas.
 *
 * Fallback (cliente antiguo / servidor sin el bloque): se descartan los estados
 * terminales, igual que antes.
 */

import type { Round, TieResolutionRecord } from '../types/domain.ts';

export function isTieResolutionAuthoritative(
  record: TieResolutionRecord | null | undefined,
  round?: Round | null
): boolean {
  if (!record) return false;

  const deliberation = (round as any)?.deliberation;
  if (typeof deliberation?.resolutionValid === 'boolean') {
    return deliberation.resolutionValid === true;
  }

  const status = (record as any)?.status;
  return status !== 'superseded' && status !== 'invalidated';
}

/** Motivo legible para la UI cuando una resolución almacenada ya no autoriza. */
export function describeRevokedTieResolution(
  record: TieResolutionRecord | null | undefined,
  round?: Round | null
): string | null {
  if (!record || isTieResolutionAuthoritative(record, round)) return null;
  const status = (record as any)?.status;
  const revocation = (round as any)?.deliberation?.resolutionStatus;
  if (status === 'invalidated') return 'quedó INVALIDADA porque el resultado cambió';
  if (status === 'superseded' || revocation === 'superseded') return 'quedó SUPERADA por una reapertura';
  return 'ya no corresponde al resultado vigente';
}
