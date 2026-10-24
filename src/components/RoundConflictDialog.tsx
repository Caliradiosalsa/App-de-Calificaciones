import React, { useCallback, useEffect, useRef } from 'react';
import { AlertTriangle, ArrowLeftRight, Check, RefreshCw } from 'lucide-react';
import type { RoundVersionConflictPayload } from '../services/api';

interface RoundConflictDialogProps {
  conflict: RoundVersionConflictPayload;
  attemptedLabel: string;
  onKeepServer: () => void;
  onReapply: () => void;
  onCancel: () => void;
  isResolving?: boolean;
}

/**
 * Diálogo de conflicto de concurrencia de ronda (Step 3F, D7 / GATE-D).
 *
 * El servidor NUNCA elige: devuelve la versión vigente junto al intento y
 * responde 409. Este diálogo existe para que la mesa de control decida con la
 * comparación delante.
 *
 * Ninguna opción viene resaltada por defecto: resaltarla condicionaría cuál
 * versión sobrevive (AGENTS.md, diálogo de conflicto de notas).
 *
 * Reaplicar mi cambio NO es una sobrescritura silenciosa: es un envío nuevo,
 * con la versión vigente, que el servidor vuelve a validar.
 */
export const RoundConflictDialog: React.FC<RoundConflictDialogProps> = ({
  conflict,
  attemptedLabel,
  onKeepServer,
  onReapply,
  onCancel,
  isResolving = false,
}) => {
  const { currentRound, expectedVersion, currentVersion, attemptedPatch } = conflict;

  const dialogRef = useRef<HTMLDivElement>(null);
  const keepServerRef = useRef<HTMLButtonElement>(null);

  const FOCUSABLE =
    'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

  /**
   * Escape cierra y Tab queda atrapado dentro del diálogo (WCAG 2.1.2). Al
   * cerrar, el foco vuelve al elemento que abrió el diálogo.
   */
  const handleKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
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
    keepServerRef.current?.focus();
    return () => {
      opener?.focus?.();
    };
  }, []);

  const attemptedSummary = (() => {
    if (!attemptedPatch || typeof attemptedPatch !== 'object') return '—';
    try {
      return JSON.stringify(attemptedPatch, null, 2);
    } catch {
      return '—';
    }
  })();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
      onKeyDown={handleKeyDown}
    >
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="round-conflict-title"
        aria-describedby="round-conflict-summary"
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-3xl border-2 border-amber-500 bg-slate-900 p-6 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="w-6 h-6 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="flex-1">
            <h2 id="round-conflict-title" className="text-lg font-black text-white">
              La ronda cambió mientras editabas
            </h2>
            <p id="round-conflict-summary" className="mt-1 text-sm text-slate-300">
              Tu edición se basaba en la versión{' '}
              <span className="font-bold text-amber-300">{expectedVersion}</span>, pero la versión
              vigente es <span className="font-bold text-emerald-300">{currentVersion}</span>. El
              servidor no aplica cambios a ciegas: decide qué versión sobrevive.
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-3 sm:grid-cols-2">
          <section className="rounded-2xl border border-slate-700 bg-slate-800/60 p-4">
            <h3 className="text-xs font-black uppercase tracking-wide text-emerald-300">
              Versión vigente (servidor)
            </h3>
            <p className="mt-1 text-xs text-slate-400">
              Estado: <span className="font-bold text-white">{currentRound?.status ?? '—'}</span> ·
              versión <span className="font-bold text-white">{currentVersion}</span>
            </p>
            {currentRound?.qualifyingSlots !== undefined && (
              <p className="mt-1 text-xs text-slate-400">
                Cupos de clasificación:{' '}
                <span className="font-bold text-white">{currentRound.qualifyingSlots}</span>
              </p>
            )}
          </section>

          <section className="rounded-2xl border border-amber-500/60 bg-slate-800/60 p-4">
            <h3 className="text-xs font-black uppercase tracking-wide text-amber-300">
              Tu intento ({attemptedLabel})
            </h3>
            <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-xl bg-slate-950/70 p-3 text-[11px] text-slate-200">
              {attemptedSummary}
            </pre>
          </section>
        </div>

        <div className="mt-5 flex flex-col gap-2">
          <button
            ref={keepServerRef}
            type="button"
            onClick={onKeepServer}
            disabled={isResolving}
            className="w-full min-h-12 px-4 py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 border border-slate-500 text-white font-bold text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <Check className="w-4 h-4 shrink-0" aria-hidden="true" />
            Descartar mi cambio y quedarme con la versión vigente
          </button>

          <button
            type="button"
            onClick={onReapply}
            disabled={isResolving}
            className="w-full min-h-12 px-4 py-3 rounded-2xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm transition flex items-center justify-center gap-2 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            {isResolving ? (
              <RefreshCw className="w-4 h-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
            ) : (
              <ArrowLeftRight className="w-4 h-4 shrink-0" aria-hidden="true" />
            )}
            Reaplicar mi cambio sobre la versión vigente
          </button>

          <button
            type="button"
            onClick={onCancel}
            disabled={isResolving}
            className="w-full min-h-11 px-4 py-2.5 rounded-2xl text-slate-300 hover:text-white text-xs font-semibold transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            Volver sin decidir (la ronda queda como está)
          </button>
        </div>
      </div>
    </div>
  );
};
