import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  CheckCircle2,
  ChevronRight,
  CircleSlash,
  Flag,
  Gavel,
  Info,
  Loader2,
  Lock,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Users,
} from 'lucide-react';
import { api, RoundVersionConflictError, RoundQualificationResponse } from '../services/api';
import type { Round, RoundStatus } from '../types/domain';
import type { Category, User } from '../types/scoring';
import { RoundConflictDialog } from './RoundConflictDialog';

interface RoundAdminPanelProps {
  categories: Category[];
  users: User[];
  currentUser: User;
  rounds: Round[];
  onRoundsChanged?: () => void;
}

/** Acciones que se pueden reaplicar sobre la versión vigente tras un 409. */
type RoundAction =
  | { kind: 'ready' }
  | { kind: 'draft' }
  | { kind: 'open' }
  | { kind: 'close' }
  | { kind: 'finalize' }
  | { kind: 'reopen'; reason: string }
  | { kind: 'override'; reason: string };

const STATUS_LABEL: Record<RoundStatus, string> = {
  draft: 'Borrador',
  ready: 'Lista',
  open: 'Abierta',
  scoring: 'En captura',
  deliberating: 'En deliberación',
  closed: 'Cerrada',
  published: 'Publicada',
};

const STATUS_STYLE: Record<RoundStatus, string> = {
  draft: 'bg-slate-700 text-slate-100 border-slate-500',
  ready: 'bg-sky-900 text-sky-100 border-sky-500',
  open: 'bg-emerald-900 text-emerald-100 border-emerald-500',
  scoring: 'bg-amber-900 text-amber-100 border-amber-500',
  deliberating: 'bg-purple-900 text-purple-100 border-purple-500',
  closed: 'bg-slate-800 text-slate-200 border-slate-500',
  published: 'bg-teal-900 text-teal-100 border-teal-500',
};

const MIN_TOUCH = 'min-h-11';

/**
 * Panel de administración de rondas (Step 3F, §15).
 *
 * Es un cliente PURO de la autoridad del servidor:
 * - no calcula ranking ni clasificación (solo LEE la que devuelve el servidor);
 * - no decide si una transición es legal (la habilita, pero el servidor manda);
 * - no resuelve conflictos de concurrencia por su cuenta (pregunta).
 */
export const RoundAdminPanel: React.FC<RoundAdminPanelProps> = ({
  categories,
  users,
  currentUser,
  rounds,
  onRoundsChanged,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [statusFilter, setStatusFilter] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [qualification, setQualification] = useState<RoundQualificationResponse | null>(null);
  const [conflict, setConflict] = useState<{
    payload: RoundVersionConflictError['conflict'];
    action: RoundAction;
  } | null>(null);
  const [reasonDialog, setReasonDialog] = useState<{ action: 'reopen' | 'override' } | null>(null);
  const [reason, setReason] = useState('');

  const isSuperAdmin = currentUser.role === 'superadmin';
  const isAdmin = currentUser.role === 'admin' || currentUser.role === 'superadmin';

  const visibleRounds = useMemo(
    () => (statusFilter ? rounds.filter((r) => r.status === statusFilter) : rounds),
    [rounds, statusFilter]
  );

  const selected = useMemo(
    () => visibleRounds.find((r) => r.id === selectedId) || rounds.find((r) => r.id === selectedId) || null,
    [visibleRounds, rounds, selectedId]
  );

  const judgesById = useMemo(() => {
    const map = new Map<string, string>();
    for (const user of users) map.set(user.id, user.name || user.username);
    return map;
  }, [users]);

  const modalityName = useCallback(
    (round: Round) => {
      for (const category of categories) {
        const modality = category.modalities?.find((m) => m.id === round.modalityId);
        if (modality) return `${category.name} · ${modality.name}`;
      }
      return round.modalityId;
    },
    [categories]
  );

  useEffect(() => {
    setQualification(null);
  }, [selectedId]);

  const runAction = useCallback(
    async (action: RoundAction, version?: number) => {
      if (!selected) return;
      setBusy(true);
      setError(null);
      setNotice(null);
      try {
        const expectedVersion = typeof version === 'number' ? version : selected.version;
        switch (action.kind) {
          case 'ready':
            await api.markRoundReady(selected.id, expectedVersion);
            setNotice('Ronda marcada como lista.');
            break;
          case 'draft':
            await api.markRoundDraft(selected.id, expectedVersion);
            setNotice('Ronda devuelta a borrador.');
            break;
          case 'open':
            await api.openRound(selected.id, expectedVersion);
            setNotice('Ronda abierta: panel y configuración congelados.');
            break;
          case 'close':
            await api.closeRound(selected.id, {}, expectedVersion);
            setNotice('Ronda cerrada.');
            break;
          case 'finalize':
            await api.finalizeRound(selected.id, expectedVersion);
            setNotice('Ronda publicada: resultados y clasificación congelados.');
            break;
          case 'reopen':
            await api.reopenRound(selected.id, action.reason, expectedVersion);
            setNotice('Ronda reabierta. El cierre y la publicación anteriores quedan en el historial.');
            break;
          case 'override':
            await api.emergencyQuorumOverride(selected.id, action.reason, expectedVersion);
            setNotice('Cierre con dispensa administrativa registrado.');
            break;
        }
        setReasonDialog(null);
        setReason('');
        onRoundsChanged?.();
      } catch (err: any) {
        if (err instanceof RoundVersionConflictError) {
          // El servidor NO elige: se muestra la versión vigente frente al intento.
          setConflict({ payload: err.conflict, action });
        } else {
          setError(err?.message || 'No se pudo completar la operación.');
        }
      } finally {
        setBusy(false);
      }
    },
    [selected, onRoundsChanged]
  );

  const loadQualification = useCallback(async () => {
    if (!selected) return;
    setBusy(true);
    setError(null);
    try {
      const result = await api.getRoundQualification(selected.id);
      setQualification(result);
    } catch (err: any) {
      setError(err?.message || 'No se pudo consultar la cualificación.');
    } finally {
      setBusy(false);
    }
  }, [selected]);

  if (!isAdmin) {
    return (
      <section className="rounded-2xl border border-slate-700 bg-slate-800/50 p-6">
        <h3 className="flex items-center gap-2 text-base font-black text-white">
          <Lock className="w-5 h-5 text-slate-400" aria-hidden="true" />
          Administración de rondas
        </h3>
        <p className="mt-2 text-sm text-slate-300">
          Esta sección es exclusiva de la mesa de control. Tu rol no tiene acceso a la
          configuración del ciclo de vida de las rondas.
        </p>
      </section>
    );
  }

  const canReapply = conflict !== null;

  return (
    <section className="space-y-4" aria-labelledby="round-admin-title">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <h3 id="round-admin-title" className="flex items-center gap-2 text-base font-black text-white">
          <Flag className="w-5 h-5 text-amber-400" aria-hidden="true" />
          Administración de rondas
        </h3>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          <span>Estado</span>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className={`${MIN_TOUCH} rounded-xl border border-slate-600 bg-slate-800 px-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
          >
            <option value="">Todas</option>
            {Object.keys(STATUS_LABEL).map((status) => (
              <option key={status} value={status}>
                {STATUS_LABEL[status as RoundStatus]}
              </option>
            ))}
          </select>
        </label>
      </header>

      {error && (
        <p
          role="alert"
          className="flex items-start gap-2 rounded-xl border border-red-500 bg-red-950/60 p-3 text-sm text-red-100"
        >
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{error}</span>
        </p>
      )}
      {notice && (
        <p
          role="status"
          className="flex items-start gap-2 rounded-xl border border-emerald-500 bg-emerald-950/60 p-3 text-sm text-emerald-100"
        >
          <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span>{notice}</span>
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.2fr)]">
        {/* LISTA DE RONDAS */}
        <div className="rounded-2xl border border-slate-700 bg-slate-800/40">
          <h4 className="border-b border-slate-700 px-4 py-3 text-xs font-black uppercase tracking-wide text-slate-300">
            Rondas ({visibleRounds.length})
          </h4>
          {visibleRounds.length === 0 ? (
            <p className="px-4 py-6 text-sm text-slate-400">
              No hay rondas que coincidan con el filtro.
            </p>
          ) : (
            <ul className="max-h-96 divide-y divide-slate-700 overflow-y-auto">
              {visibleRounds.map((round) => (
                <li key={round.id}>
                  <button
                    type="button"
                    onClick={() => setSelectedId(round.id)}
                    aria-current={round.id === selectedId ? 'true' : undefined}
                    className={`${MIN_TOUCH} flex w-full items-center justify-between gap-3 px-4 py-3 text-left transition hover:bg-slate-700/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                      round.id === selectedId ? 'bg-slate-700/70' : ''
                    }`}
                  >
                    <span className="min-w-0">
                      <span className="block truncate text-sm font-bold text-white">{round.name}</span>
                      <span className="block truncate text-xs text-slate-400">
                        {modalityName(round)}
                      </span>
                    </span>
                    <span className="flex shrink-0 items-center gap-2">
                      <span
                        className={`rounded-full border px-2 py-0.5 text-[11px] font-bold ${STATUS_STYLE[round.status]}`}
                      >
                        {STATUS_LABEL[round.status]}
                        <span className="sr-only"> — estado actual de la ronda</span>
                      </span>
                      <ChevronRight className="w-4 h-4 text-slate-500" aria-hidden="true" />
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* DETALLE */}
        <div className="rounded-2xl border border-slate-700 bg-slate-800/40">
          {!selected ? (
            <p className="px-4 py-6 text-sm text-slate-400">
              Selecciona una ronda para ver su configuración y las acciones disponibles.
            </p>
          ) : (
            <div className="space-y-4 p-4">
              <header className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h4 className="text-base font-black text-white">{selected.name}</h4>
                  <p className="text-xs text-slate-400">
                    {modalityName(selected)} · versión{' '}
                    <span className="font-bold text-slate-200">{selected.version ?? 0}</span>
                  </p>
                </div>
                <span
                  className={`rounded-full border px-3 py-1 text-xs font-bold ${STATUS_STYLE[selected.status]}`}
                >
                  {STATUS_LABEL[selected.status]}
                </span>
              </header>

              <dl className="grid gap-2 text-xs text-slate-300 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
                  <dt className="flex items-center gap-1 font-bold text-slate-200">
                    <Users className="w-3.5 h-3.5" aria-hidden="true" />
                    Panel de jurados
                  </dt>
                  <dd className="mt-1">
                    {selected.judgePanel?.assignedJudgeIds?.length
                      ? selected.judgePanel.assignedJudgeIds
                          .map((id) => judgesById.get(id) || id)
                          .join(', ')
                      : 'Sin panel asignado'}
                    {selected.isPanelLocked && (
                      <span className="ml-2 inline-flex items-center gap-1 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-200">
                        <Lock className="w-3 h-3" aria-hidden="true" /> congelado
                      </span>
                    )}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
                  <dt className="flex items-center gap-1 font-bold text-slate-200">
                    <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
                    Quórum
                  </dt>
                  <dd className="mt-1">
                    {selected.judgePanel?.quorum?.mode === 'percentage'
                      ? `${selected.judgePanel.quorum.minPanelPercentage}% del panel`
                      : `${selected.judgePanel?.quorum?.minJudgeCount ?? '—'} jueces`}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
                  <dt className="flex items-center gap-1 font-bold text-slate-200">
                    <Gavel className="w-3.5 h-3.5" aria-hidden="true" />
                    Cupos de clasificación
                  </dt>
                  <dd className="mt-1">
                    {selected.qualifyingSlots === undefined
                      ? 'La ronda no declara avance'
                      : `${selected.qualifyingSlots} cupos (máximo)`}
                  </dd>
                </div>
                <div className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
                  <dt className="flex items-center gap-1 font-bold text-slate-200">
                    <CalendarClock className="w-3.5 h-3.5" aria-hidden="true" />
                    Snapshot histórico
                  </dt>
                  <dd className="mt-1">
                    {selected.snapshot
                      ? `Congelado el ${new Date(selected.snapshot.capturedAt).toLocaleString()}`
                      : 'Sin congelar (la ronda no se ha abierto)'}
                  </dd>
                </div>
              </dl>

              {/* ACCIONES LEGALES SEGÚN EL ESTADO */}
              <div className="flex flex-wrap gap-2">
                {selected.status === 'draft' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction({ kind: 'ready' })}
                      className={`${MIN_TOUCH} rounded-2xl bg-sky-600 hover:bg-sky-500 px-4 text-sm font-bold text-white transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                    >
                      Marcar lista
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction({ kind: 'open' })}
                      className={`${MIN_TOUCH} rounded-2xl bg-emerald-600 hover:bg-emerald-500 px-4 text-sm font-bold text-white transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                    >
                      Abrir ronda
                    </button>
                  </>
                )}
                {selected.status === 'ready' && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction({ kind: 'open' })}
                      className={`${MIN_TOUCH} rounded-2xl bg-emerald-600 hover:bg-emerald-500 px-4 text-sm font-bold text-white transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                    >
                      Abrir ronda
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction({ kind: 'draft' })}
                      className={`${MIN_TOUCH} rounded-2xl bg-slate-700 hover:bg-slate-600 px-4 text-sm font-bold text-white transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                    >
                      Volver a borrador
                    </button>
                  </>
                )}
                {(selected.status === 'open' || selected.status === 'scoring') && (
                  <>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => runAction({ kind: 'close' })}
                      className={`${MIN_TOUCH} rounded-2xl bg-amber-600 hover:bg-amber-500 px-4 text-sm font-bold text-white transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                    >
                      Cerrar ronda
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setReasonDialog({ action: 'override' })}
                      className={`${MIN_TOUCH} rounded-2xl border border-slate-500 bg-slate-800 hover:bg-slate-700 px-4 text-sm font-bold text-slate-100 transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                    >
                      Cerrar con dispensa (motivo)
                    </button>
                  </>
                )}
                {selected.status === 'deliberating' && (
                  <p className="flex items-start gap-2 rounded-xl border border-purple-500 bg-purple-950/50 p-3 text-xs text-purple-100">
                    <Info className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
                    <span>
                      La ronda tiene un empate que exige decisión humana. Registra la resolución
                      del jurado en el podio para poder cerrar la ronda.
                    </span>
                  </p>
                )}
                {selected.status === 'closed' && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => runAction({ kind: 'finalize' })}
                    className={`${MIN_TOUCH} rounded-2xl bg-teal-600 hover:bg-teal-500 px-4 text-sm font-bold text-white transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                  >
                    Publicar resultados
                  </button>
                )}
                {(selected.status === 'closed' || selected.status === 'published') && isSuperAdmin && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => setReasonDialog({ action: 'reopen' })}
                    className={`${MIN_TOUCH} rounded-2xl border border-amber-500 bg-slate-800 hover:bg-slate-700 px-4 text-sm font-bold text-amber-200 transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                  >
                    Reabrir ronda (motivo)
                  </button>
                )}
                {(selected.status === 'closed' || selected.status === 'published') && !isSuperAdmin && (
                  <p className="flex items-center gap-2 text-xs text-slate-400">
                    <CircleSlash className="w-4 h-4" aria-hidden="true" />
                    La reapertura es exclusiva del superadministrador.
                  </p>
                )}
              </div>

              {/* HISTORIAL DE PUBLICACIONES */}
              {selected.publicationHistory && selected.publicationHistory.length > 0 && (
                <section className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
                  <h5 className="flex items-center gap-1 text-xs font-black uppercase tracking-wide text-slate-300">
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    Publicaciones superadas
                  </h5>
                  <ul className="mt-2 space-y-1 text-xs text-slate-300">
                    {selected.publicationHistory.map((entry, index) => (
                      <li key={`${entry.supersededAt}-${index}`}>
                        Publicada el {entry.previousPublishedAt ? new Date(entry.previousPublishedAt).toLocaleString() : '—'}{' '}
                        · superada el {new Date(entry.supersededAt).toLocaleString()}
                        {entry.reason ? ` · motivo: ${entry.reason}` : ''}
                      </li>
                    ))}
                  </ul>
                </section>
              )}

              {/* CUALIFICACIÓN (solo lectura: la calcula el servidor) */}
              <section className="rounded-xl border border-slate-700 bg-slate-900/60 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h5 className="flex items-center gap-1 text-xs font-black uppercase tracking-wide text-slate-300">
                    <Gavel className="w-3.5 h-3.5" aria-hidden="true" />
                    Cualificación
                  </h5>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={loadQualification}
                    className={`${MIN_TOUCH} rounded-xl border border-slate-500 bg-slate-800 hover:bg-slate-700 px-3 text-xs font-bold text-slate-100 transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
                  >
                    {busy ? (
                      <Loader2 className="w-3.5 h-3.5 motion-safe:animate-spin" aria-hidden="true" />
                    ) : (
                      <RefreshCw className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    <span className="ml-1">Consultar</span>
                  </button>
                </div>

                {qualification?.qualification?.tieAtCut && (
                  <p className="mt-2 rounded-lg border border-amber-500 bg-amber-950/50 p-2 text-xs text-amber-100">
                    Hay empate en la línea de corte: avanzan todos los empatados. No se aplicó
                    ningún criterio secundario.
                  </p>
                )}

                {(() => {
                  const source = qualification?.qualification || qualification?.derived;
                  if (!source) return null;
                  const assignments = (source as any).assignments || [];
                  if (assignments.length === 0) {
                    return (
                      <p className="mt-2 text-xs text-slate-400">
                        La ronda no declara cupos de clasificación: nadie avanza automáticamente.
                      </p>
                    );
                  }
                  return (
                    <ul className="mt-2 space-y-1 text-xs">
                      {assignments.map((assignment: any) => (
                        <li
                          key={assignment.dancerId}
                          className="flex items-center justify-between gap-2 rounded-lg border border-slate-700 bg-slate-900/70 px-3 py-2"
                        >
                          <span className="min-w-0 truncate text-slate-200">
                            <span className="font-bold">#{assignment.rank || '—'}</span>{' '}
                            {assignment.participantName}
                            {assignment.didNotShow && (
                              <span className="ml-2 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-bold text-slate-300">
                                ausente
                              </span>
                            )}
                          </span>
                          <span
                            className={`shrink-0 rounded-full border px-2 py-0.5 text-[11px] font-bold ${
                              assignment.isQualified
                                ? 'border-emerald-500 bg-emerald-900 text-emerald-100'
                                : 'border-slate-600 bg-slate-800 text-slate-300'
                            }`}
                          >
                            {assignment.isQualified ? 'Clasifica' : 'No clasifica'}
                            <span className="sr-only">
                              {assignment.isQualified
                                ? ' — avanza a la siguiente ronda'
                                : ' — no avanza a la siguiente ronda'}
                            </span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  );
                })()}

                {qualification?.frozen && (
                  <p className="mt-2 text-[11px] text-slate-400">
                    Decisión congelada al publicar: {new Date(qualification.qualification!.computedAt).toLocaleString()}.
                  </p>
                )}
              </section>
            </div>
          )}
        </div>
      </div>

      {/* DIÁLOGO DE MOTIVO (reapertura / dispensa) */}
      {reasonDialog && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4">
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="round-reason-title"
            className="w-full max-w-lg rounded-3xl border-2 border-amber-500 bg-slate-900 p-6"
          >
            <h4 id="round-reason-title" className="text-base font-black text-white">
              {reasonDialog.action === 'reopen'
                ? 'Reabrir la ronda requiere un motivo formal'
                : 'La dispensa de cierre requiere un motivo formal'}
            </h4>
            <p className="mt-1 text-xs text-slate-300">
              Mínimo 10 caracteres. El motivo queda en la auditoría con tu identidad y la hora.
            </p>
            <textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              rows={3}
              aria-label="Motivo formal"
              className="mt-3 w-full rounded-xl border border-slate-600 bg-slate-800 p-3 text-sm text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
            />
            {reason.trim().length > 0 && reason.trim().length < 10 && (
              <p className="mt-1 text-xs text-amber-300" role="alert">
                Faltan caracteres: el motivo debe tener al menos 10.
              </p>
            )}
            <div className="mt-4 flex flex-col gap-2 sm:flex-row-reverse">
              <button
                type="button"
                disabled={busy || reason.trim().length < 10}
                onClick={() =>
                  runAction(
                    reasonDialog.action === 'reopen'
                      ? { kind: 'reopen', reason: reason.trim() }
                      : { kind: 'override', reason: reason.trim() }
                  )
                }
                className={`${MIN_TOUCH} rounded-2xl bg-amber-400 hover:bg-amber-300 px-4 text-sm font-black text-slate-950 transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
              >
                Confirmar
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  setReasonDialog(null);
                  setReason('');
                }}
                className={`${MIN_TOUCH} rounded-2xl bg-slate-800 hover:bg-slate-700 px-4 text-sm font-bold text-slate-200 transition disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400`}
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* CONFLICTO DE CONCURRENCIA: el servidor no elige */}
      {conflict && (
        <RoundConflictDialog
          conflict={conflict.payload}
          attemptedLabel={
            conflict.action.kind === 'reopen'
              ? 'reapertura'
              : conflict.action.kind === 'override'
              ? 'cierre con dispensa'
              : conflict.action.kind
          }
          isResolving={busy}
          onKeepServer={() => {
            setConflict(null);
            setNotice('Se conservó la versión vigente de la ronda.');
            onRoundsChanged?.();
          }}
          onReapply={() => {
            const action = conflict.action;
            const version = conflict.payload.currentVersion;
            setConflict(null);
            void runAction(action, version);
          }}
          onCancel={() => setConflict(null)}
        />
      )}
    </section>
  );
};
