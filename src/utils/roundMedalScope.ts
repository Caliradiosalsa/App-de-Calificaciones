/**
 * Ámbito de puestos premiados efectivo de una ronda (Step 3I — W3/F-02, AC-3I-15/16).
 *
 * Autoridad ÚNICA, compartida por servidor y cliente: la exportación y el preview
 * administrativos deben etiquetar los reconocimientos con el ámbito CONGELADO, no con la
 * configuración viva que la mesa pueda haber editado después de abrir la ronda.
 *
 * Jerarquía (idéntica a `roundResults`): snapshot → modalidad → categoría → 0.
 *
 * Sin dependencias de servidor: es seguro importarlo desde componentes de React.
 */

import type { Round, RoundSnapshot } from '../types/domain.ts';
import type { Category } from '../types/scoring.ts';

/** Valor de `additionalMedalists` que gobierna el resultado de la ronda. */
export function resolveRoundAdditionalMedalists(
  round: Round | undefined | null,
  categories: Category[] | undefined | null,
  roundSnapshots?: Record<string, RoundSnapshot | undefined> | null
): number | undefined {
  if (!round) return undefined;

  /*
   * El snapshot puede vivir embebido en la ronda O en el mapa `roundSnapshots`.
   * El motor canónico acepta ambos (`round.snapshot || state.roundSnapshots[id]`);
   * leer solo el embebido hacía discrepar el desempate y el gate de cierre (Step 3H).
   */
  const snapshot = round.snapshot || roundSnapshots?.[round.id];
  const snapshotValue = snapshot?.additionalMedalists;
  if (typeof snapshotValue === 'number' && Number.isFinite(snapshotValue)) return snapshotValue;

  const cats = Array.isArray(categories) ? categories : [];
  const category =
    cats.find((c) => c.id === round.categoryId) ||
    cats.find((c) => (c.modalities || []).some((m) => m.id === round.modalityId));
  if (!category) return undefined;

  const modality = (category.modalities || []).find((m) => m.id === round.modalityId);
  if (modality && typeof modality.additionalMedalists === 'number') return modality.additionalMedalists;
  if (typeof category.additionalMedalists === 'number') return category.additionalMedalists;
  return 0;
}

/**
 * Nombre de archivo / etiqueta legible del ámbito premiado, para que la UI pueda
 * declarar que un preview sin snapshot usa configuración VIVA (AC-3I-16).
 */
export function hasFrozenAwardedScope(
  round: Round | undefined | null,
  roundSnapshots?: Record<string, RoundSnapshot | undefined> | null
): boolean {
  if (!round) return false;
  const snapshot = round.snapshot || roundSnapshots?.[round.id];
  return typeof snapshot?.additionalMedalists === 'number' && Number.isFinite(snapshot.additionalMedalists);
}
