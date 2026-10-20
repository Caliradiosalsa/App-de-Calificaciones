import React, { useCallback, useEffect, useRef } from 'react';
import { AlertTriangle, ArrowLeftRight, Check, RefreshCw, Scale } from 'lucide-react';
import type { ScoreConflictPayload } from '../services/api';
import type { Criterion } from '../types/scoring';

interface ScoreConflictDialogProps {
  conflict: ScoreConflictPayload;
  dancerName: string;
  criteria: Criterion[];
  formatScore: (n: number) => string;
  onKeepServer: () => void;
  onOverwrite: () => void;
  onCancel: () => void;
  isResolving?: boolean;
}

/**
 * Diálogo de resolución de conflicto de concurrencia.
 *
 * El servidor entrega 409 con AMBAS versiones y nunca elige por el juez. Este diálogo
 * existe para que la decisión la tome una persona con la comparación delante.
 *
 * Ambas acciones son explícitas: no hay opción por defecto ni predominantemente
 * resaltada que empuje al juez a resolver de un vistazo sin leer.
 */
export const ScoreConflictDialog: React.FC<ScoreConflictDialogProps> = ({
  conflict,
  dancerName,
  criteria,
  formatScore,
  onKeepServer,
  onOverwrite,
  onCancel,
  isResolving = false,
}) => {
  const { currentScore, attemptedScore, currentRevision } = conflict;

  const dialogRef = useRef<HTMLDivElement>(null);
  const keepServerRef = useRef<HTMLButtonElement>(null);

  const FOCUSABLE =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Escape cierra. Tab queda atrapado dentro del diálogo (WCAG 2.1.2): un juez que navega
   * solo con teclado no debe poder saltar al fondo de la página ni perder la decisión.
   * Al cerrar, el foco vuelve al elemento que abrió el diálogo.
   */
  const handleKeyDown = useCallback(
    (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCancel();
        return;
      }

      if (e.key !== 'Tab') return;
      const root = dialogRef.current;
      if (!root) return;

      const items = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
        (el) => el.offsetParent !== null || el === document.activeElement
      );
      if (items.length === 0) return;

      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement as HTMLElement | null;

      if (e.shiftKey && (active === first || !root.contains(active))) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    },
    [onCancel]
  );

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null;
    document.addEventListener('keydown', handleKeyDown);
    // El fondo no debe ser navegable mientras el modal está abierto.
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    // Mueve el foco al interior para que un lector de pantalla anuncie el diálogo.
    keepServerRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
      document.body.style.overflow = prevOverflow;
      opener?.focus?.();
    };
  }, [handleKeyDown]);

  const currentCriteria = currentScore?.criteriaScores || {};
  const currentPenalty = currentScore?.penalty || 0;

  const rows = criteria.map((c) => {
    const mine = attemptedScore.criteriaScores?.[c.id];
    const theirs = currentCriteria[c.id];
    const differs =
      mine !== undefined && theirs !== undefined && Math.abs(Number(mine) - Number(theirs)) > 0.001;
    return { id: c.id, name: c.name, mine, theirs, differs };
  });

  const penaltyDiffers =
    Math.abs(Number(attemptedScore.penalty || 0) - currentPenalty) > 0.001;

  const differingCount = rows.filter((r) => r.differs).length + (penaltyDiffers ? 1 : 0);

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-950/95 backdrop-blur-sm overflow-y-auto">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="conflict-title"
        aria-describedby="conflict-summary"
        className="w-full max-w-2xl bg-slate-900 border-2 border-amber-500/50 rounded-3xl shadow-2xl my-4 motion-safe:animate-in motion-safe:fade-in motion-safe:zoom-in-95"
      >
        {/* Cabecera */}
        <div className="flex items-start gap-3 p-5 sm:p-6 border-b border-slate-800">
          <div className="w-11 h-11 shrink-0 rounded-2xl bg-amber-500/15 border border-amber-500/40 flex items-center justify-center">
            <AlertTriangle className="w-5 h-5 text-amber-400" aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <h2
              id="conflict-title"
              className="text-base sm:text-lg font-black text-white leading-tight"
            >
              La calificación cambió mientras la guardabas
            </h2>
            <p id="conflict-summary" className="text-xs text-slate-400 mt-1 leading-relaxed">
              <span className="font-semibold text-slate-200">{dancerName}</span> · la mesa de
              control modificó esta nota (revisión actual {currentRevision}).{' '}
              <span className="text-amber-300 font-semibold">
                {differingCount === 0
                  ? 'No hay diferencias numéricas, pero las versiones no coinciden.'
                  : `${differingCount} ${differingCount === 1 ? 'diferencia' : 'diferencias'}.`}
              </span>
            </p>
          </div>
        </div>

        {/* Comparación */}
        <div className="p-5 sm:p-6 space-y-4">
          <div className="flex items-center gap-2 text-[11px] font-bold uppercase tracking-wider text-slate-400">
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
            <span>Comparación de versiones</span>
          </div>

          {/*
            Encabezado de columnas. Cada lado se nombra con texto: el significado no
            depende del color (WCAG 1.4.1). En móvil la tabla se reflowa a filas, con la
            etiqueta de cada columna repetida por fila.
          */}
          <div className="hidden sm:grid grid-cols-[1fr_auto_auto] gap-2 items-center text-[10px] font-bold uppercase tracking-wide">
            <span className="text-slate-400">Criterio</span>
            <span className="w-20 sm:w-24 text-center text-sky-300">En el servidor</span>
            <span className="w-20 sm:w-24 text-center text-amber-300">Lo que guardaste</span>
          </div>

          {/*
            El borde de la fila es decorativo y no alcanza 3:1 de forma aislada. Eso es
            aceptable bajo WCAG 1.4.11 porque NUNCA es el único portador del significado:
            la diferencia se marca por fondo, por color de valor, y por el texto `sr-only`
            "valor distinto entre versiones" que un lector de pantalla anuncia.
          */}
          {/*
            El degradado inferior avisa de que la lista continúa: sin él, una fila cortada
            a media altura parece un fallo de render en lugar de "desplázate".
          */}
          <div className="relative">
            <ul className="space-y-1.5 max-h-64 overflow-y-auto pr-1 pb-1">
              {rows.map((r) => (
              <li
                key={r.id}
                className={`grid grid-cols-2 sm:grid-cols-[1fr_auto_auto] gap-x-2 gap-y-1 items-center p-2.5 rounded-xl border ${
                  r.differs
                    ? 'bg-amber-500/10 border-amber-400/50'
                    : 'bg-slate-950/50 border-slate-600'
                }`}
              >
                <span className="col-span-2 sm:col-span-1 text-xs text-slate-200 font-medium truncate">
                  {r.name}
                  {r.differs && (
                    <span className="sr-only"> — valor distinto entre versiones</span>
                  )}
                </span>
                <span className="text-[10px] sm:hidden text-slate-400">En el servidor</span>
                <span
                  className={`w-full sm:w-20 sm:text-center font-mono text-sm font-bold ${
                    r.differs ? 'text-sky-300' : 'text-slate-400'
                  }`}
                >
                  {r.theirs !== undefined ? formatScore(Number(r.theirs)) : '—'}
                </span>
                <span className="text-[10px] sm:hidden text-slate-400">Lo que guardaste</span>
                <span
                  className={`w-full sm:w-20 sm:text-center font-mono text-sm font-bold ${
                    r.differs ? 'text-amber-300' : 'text-slate-400'
                  }`}
                >
                  {r.mine !== undefined ? formatScore(Number(r.mine)) : '—'}
                </span>
              </li>
            ))}

            {penaltyDiffers && (
              <li className="grid grid-cols-2 sm:grid-cols-[1fr_auto_auto] gap-x-2 gap-y-1 items-center p-2.5 rounded-xl border bg-amber-500/10 border-amber-400/50">
                <span className="col-span-2 sm:col-span-1 text-xs text-slate-200 font-medium">
                  Penalización
                  <span className="sr-only"> — valor distinto entre versiones</span>
                </span>
                <span className="text-[10px] sm:hidden text-slate-400">En el servidor</span>
                <span className="w-full sm:w-20 sm:text-center font-mono text-sm font-bold text-sky-300">
                  −{formatScore(currentPenalty)}
                </span>
                <span className="text-[10px] sm:hidden text-slate-400">Lo que guardaste</span>
                <span className="w-full sm:w-20 sm:text-center font-mono text-sm font-bold text-amber-300">
                  −{formatScore(Number(attemptedScore.penalty || 0))}
                </span>
              </li>
            )}
            </ul>
            {/* Degradado de continuacion, purely visual. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 bottom-0 h-10 bg-gradient-to-t from-slate-900 via-slate-900/80 to-transparent rounded-b-xl"
            />
          </div>

          {/* Motivo de la corrección administrativa, si el servidor lo conserva */}
          {currentScore?.administrativeCorrectionReason && (
            <div className="p-3 rounded-xl bg-slate-950/70 border border-slate-600">
              <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400">
                Motivo registrado por la mesa de control
              </p>
              <p className="text-xs text-slate-200 mt-1 leading-relaxed">
                {currentScore.administrativeCorrectionReason}
              </p>
            </div>
          )}

          <p className="text-[11px] text-slate-400 leading-relaxed">
            Tu nota <strong className="text-slate-200">no se perdió sin rastro</strong>: el
            servidor la registró en el historial de conflictos con los valores que intentaste
            guardar. Elige cuál queda vigente; la otra se conserva en ese historial.
          </p>
        </div>

        {/*
          Decisión: ninguna opción viene resaltada por defecto. Resaltar una empujaría al
          juez a resolver sin leer la comparación, y el servidor no debe condicionar cuál
          versión sobrevive.
        */}
        <div className="p-5 sm:p-6 pt-0 space-y-2.5">
          <button
            ref={keepServerRef}
            type="button"
            disabled={isResolving}
            onClick={onKeepServer}
            className="w-full min-h-12 px-4 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-500 text-white font-bold text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <RefreshCw className="w-4 h-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
            <span>Cargar la versión del servidor y descartar mi cambio</span>
          </button>

          <button
            type="button"
            disabled={isResolving}
            onClick={onOverwrite}
            className="w-full min-h-12 px-4 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <Scale className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>Reemplazar con mi nota y dejarla como vigente</span>
          </button>

          <button
            type="button"
            disabled={isResolving}
            onClick={onCancel}
            className="w-full min-h-11 px-4 py-2.5 rounded-2xl text-slate-300 hover:text-white text-xs font-semibold transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <span className="inline-flex items-center gap-1.5">
              <Check className="w-3.5 h-3.5" aria-hidden="true" />
              Decidir más tarde, por ahora
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};