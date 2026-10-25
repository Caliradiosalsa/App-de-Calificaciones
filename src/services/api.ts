/**
 * API client and resilient synchronization engine.
 * Communicates with the Express backend using authorized atomic endpoints and HttpOnly cookies,
 * maintaining offline capability and LocalStorage persistence without credentials.
 */

import {
  AppDatabaseState,
  ScoreSubmission,
  Dancer,
  Category,
  Criterion,
  User,
  UserRole,
  UserUpdateResult,
  PodiumVote,
  DebateMessage,
  TieResolutionRecord,
  CompetitionSettings,
  getEffectiveMinScore,
  getEffectiveMaxPenalty,
  hasMaxTwoDecimals,
  ScoreReviewRequest,
  ScoreReviewStatus,
  INITIAL_CATEGORIES,
  INITIAL_CRITERIA,
  INITIAL_DANCERS,
  INITIAL_USERS,
} from '../types/scoring';
import type { Round, QualificationRecord } from '../types/domain';
import { SyncQueue, isRejectedByConcurrency } from './syncQueue';
import { SyncQueueItem } from './storage';
import { findScoreIndex, resolveScoringRound } from './roundScope';

const LOCAL_STORAGE_KEY = 'danza_juez_db_v1';

function findStateScoreIndex(
  state: AppDatabaseState,
  scores: ScoreSubmission[] | undefined,
  identity: { roundId?: string; dancerId: string; judgeId: string }
): number {
  const dancer = state.dancers.find((item) => item.id === identity.dancerId);
  return findScoreIndex(scores, identity, state.rounds, dancer?.categoryId);
}

export function getInitialState(): AppDatabaseState {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.categories) && Array.isArray(parsed.users)) {
        // Migration: strip any legacy credentials from client cache
        parsed.users = parsed.users.map(({ password, passwordHash, ...u }: any) => u);
        return parsed;
      }
    }
  } catch (err) {
    console.warn('Could not read from local storage:', err);
  }

  return {
    users: INITIAL_USERS,
    categories: INITIAL_CATEGORIES,
    criteria: INITIAL_CRITERIA,
    dancers: INITIAL_DANCERS,
    scores: [],
    podiumVotes: [],
    debateMessages: [],
    judgeActiveDancers: {},
    dismissedDebateVoteIds: [],
    tieResolutions: {},
    scoreReviewRequests: [],
    version: 1,
  };
}

export function saveLocalState(state: AppDatabaseState): void {
  try {
    // Ensure no passwords or hashes ever enter localStorage
    const sanitizedState: AppDatabaseState = {
      ...state,
      users: state.users.map(({ password, passwordHash, ...u }: any) => u),
    };
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(sanitizedState));
  } catch (err) {
    console.warn('Could not save to local storage:', err);
  }
}

/**
 * Conflicto de concurrencia devuelto por el servidor con HTTP 409.
 *
 * El servidor nunca elige por el juez: entrega ambas versiones (la vigente y la que se
 * intentó guardar) para que la interfaz muestre la diferencia y el juez decida.
 */
export interface ScoreConflictPayload {
  scope: 'score_revision' | 'score_missing';
  dancerId: string;
  judgeId: string;
  roundId?: string;
  expectedRevision: number;
  currentRevision: number;
  currentScore: ScoreSubmission | null;
  attemptedScore: {
    criteriaScores: Record<string, number>;
    penalty: number;
    penaltyReason?: string;
    didNotShow?: boolean;
  };
}

/**
 * Error de guardado que además transporta el conflicto de concurrencia, para que la
 * interfaz pueda abrir el diálogo de resolución en vez de mostrar un texto plano.
 */
export class ScoreConflictError extends Error {
  public readonly conflict: ScoreConflictPayload;

  constructor(message: string, conflict: ScoreConflictPayload) {
    super(message);
    this.name = 'ScoreConflictError';
    this.conflict = conflict;
  }
}


/**
 * Conflicto de concurrencia de ronda (Step 3F, D7).
 *
 * Lo entrega el servidor con 409 `round_version_conflict`. El cliente NUNCA
 * resuelve solo: muestra la versión vigente frente al intento y deja que la
 * mesa de control decida (espejo de `ScoreConflictDialog`).
 */
export interface RoundVersionConflictPayload {
  scope: 'round_version';
  roundId: string;
  expectedVersion: number;
  currentVersion: number;
  currentRound?: Round;
  attemptedPatch?: unknown;
}

export class RoundVersionConflictError extends Error {
  public readonly conflict: RoundVersionConflictPayload;

  constructor(message: string, conflict: RoundVersionConflictPayload) {
    super(message);
    this.name = 'RoundVersionConflictError';
    this.conflict = conflict;
  }
}

/**
 * Conflicto de CONTENIDO de ronda (Step 3G, ADR-3G-007).
 *
 * Lo entrega el servidor con 409 `round_content_conflict` cuando la ronda aún
 * tiene calificaciones que le pertenecen según `isScoreInRound`. El cliente NO
 * debe ofrecer "borrar igual": sería separar notas de su contexto histórico.
 */
export interface RoundContentConflictPayload {
  scope: 'round_content';
  roundId: string;
  blockingScoreCount: number;
  blockingScoreIds: string[];
  resolution: 'isScoreInRound';
}

export class RoundContentConflictError extends Error {
  public readonly conflict: RoundContentConflictPayload;

  constructor(message: string, conflict: RoundContentConflictPayload) {
    super(message);
    this.name = 'RoundContentConflictError';
    this.conflict = conflict;
  }
}

/** Cualificación derivada o congelada de una ronda (Step 3F, D2). */
export interface RoundQualificationResponse {
  roundId: string;
  roundStatus: string;
  frozen: boolean;
  qualification: QualificationRecord | null;
  derived: {
    configured: boolean;
    qualifyingSlots: number;
    qualifiedCount: number;
    tieAtCut: boolean;
    assignments: {
      dancerId: string;
      participantName: string;
      rank: number;
      isQualified: boolean;
      didNotShow?: boolean;
      finalNetScore?: number;
      judgeCount?: number;
    }[];
  } | null;
  sourceSnapshotRef: string | null;
  /**
   * Señal de DERIVA (Step 3G, ADR-3G-008), solo para la mesa de control y solo
   * lectura. Ausente para un juez. No contiene `assignments` ni `isQualified`.
   */
  drift?:
    | {
        present: boolean;
        qualifiedCountLive: number;
        qualifiedCountFrozen: number;
        differsAt: string[];
      }
    | null;
}

interface SendQueueResult {
  success: boolean;
  error?: string;
  isTerminal?: boolean;
  conflict?: ScoreConflictPayload;
}

class ApiService {
  private state: AppDatabaseState = getInitialState();
  private listeners: Set<(state: AppDatabaseState) => void> = new Set();
  private syncTimer: number | null = null;
  private isServerHealthy = true;
  private syncQueue: SyncQueue = new SyncQueue();
  private isSyncing = false;
  private inFlightRequests: Map<string, Promise<SendQueueResult>> = new Map();

  constructor() {
    this.initSync();
  }

  public getSyncQueue(): SyncQueue {
    return this.syncQueue;
  }

  public setSyncQueue(queue: SyncQueue): void {
    this.syncQueue = queue;
  }

  public isDurableStorage(): boolean {
    return this.syncQueue.isDurable();
  }

  public getQueueStorageType(): string {
    return this.syncQueue.getStorageType();
  }

  public setAllowNonDurableQueue(allow: boolean): void {
    this.syncQueue.setAllowNonDurable(allow);
  }

  public subscribe(listener: (state: AppDatabaseState) => void): () => void {
    this.listeners.add(listener);
    listener(this.state);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public getState(): AppDatabaseState {
    return this.state;
  }

  private notify() {
    saveLocalState(this.state);
    this.listeners.forEach((l) => l(this.state));
  }

  private getRequestHeaders(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    };
  }

  /** Contexto de presencia reutilizado por el latido, para no reenviar contexto. */
  private presenceContext: {
    dancerId: string;
    dancerName: string;
    categoryId: string;
    modalityId: string;
    roundId?: string;
  } | null = null;

  /**
   * Refresca el latido de presencia del juez.
   *
   * `POST /api/judge/presence` solo se dispara cuando el juez CAMBIA de participante. Sin
   * latido, un juez que permanece mucho tiempo en el mismo queda con un `timestamp` viejo, y
   * `GET /api/monitoring/judges` no puede distinguir "califica despacio" de "cerró el
   * navegador": la primera no es una desalineacion y la segunda no es nadie presente.
   *
   * Se apoya en el ciclo de sondeo que ya corre cada 2,5 s, asi que no anade peticiones.
   */
  private async sendPresenceHeartbeat(): Promise<void> {
    const ctx = this.presenceContext;
    if (!ctx) return;

    try {
      await fetch('/api/judge/presence', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(ctx),
      });
    } catch {
      // La presencia es informativa: si falla, no interrumpe la sincronización.
    }
  }

  private async initSync() {
    // 1. Recover unconfirmed operations from offline persistent storage into state
    await this.loadAndMergePendingQueue();

    // 2. Fetch latest remote state from backend
    await this.fetchRemoteState();

    // 3. Process pending queue if connected
    await this.processSyncQueue();

    // 4. Start background sync poll every 2.5 seconds and listen to reconnection events
    if (typeof window !== 'undefined') {
      this.syncTimer = window.setInterval(() => {
        this.fetchRemoteState();
        this.processSyncQueue();
        this.sendPresenceHeartbeat();
      }, 2500);

      window.addEventListener('online', () => {
        this.processSyncQueue();
      });
    }
  }

  public async loadAndMergePendingQueue(): Promise<void> {
    try {
      // 1. Recover any operations stuck in 'sending' due to abrupt shutdown
      await this.syncQueue.recoverStaleSendingOperations();

      const allQueueItems = await this.syncQueue.getAll();
      const activePending = allQueueItems.filter(
        (i) =>
          (i.status === 'pending' || i.status === 'failed_terminal') &&
          // Un rechazo por 409 no es una captura pendiente: el servidor tiene otra versión
          // vigente de esa nota y aplicarla aquí dejaría la nota rechazada como si fuera
          // la actual. Su valor sigue en la cola (durable) para que el juez pueda decidir.
          !isRejectedByConcurrency(i)
      );
      if (activePending.length === 0) return;

      activePending.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

      let scoresChanged = false;
      let dancersChanged = false;
      const currentScores = [...this.state.scores];
      let currentDancers = [...this.state.dancers];

      for (const item of activePending) {
        if (item.type === 'submit_score' && item.payload?.submission) {
          const sub: ScoreSubmission = {
            ...item.payload.submission,
            confirmed: false,
            idempotencyKey: item.idempotencyKey,
            syncStatus: item.status,
            syncError: item.error,
          };
          const identityIndex = findStateScoreIndex(this.state, currentScores, {
            roundId: sub.roundId,
            dancerId: sub.dancerId,
            judgeId: sub.judgeId,
          });
          const idx = currentScores.findIndex(
            (s) => s.idempotencyKey === item.idempotencyKey
          );
          const targetIndex = idx >= 0 ? idx : identityIndex;
          if (targetIndex >= 0) {
            currentScores[targetIndex] = sub;
          } else {
            currentScores.push(sub);
          }
          scoresChanged = true;
        } else if (item.type === 'mark_absent') {
          const { dancerId, judgeId, judgeName, criteriaIds = [], roundId } = item.payload;
          const zeroScores: Record<string, number> = {};
          criteriaIds.forEach((cId: string) => {
            zeroScores[cId] = 0;
          });
          const sub: ScoreSubmission = {
            id: `score-${item.idempotencyKey}`,
            dancerId,
            ...(roundId ? { roundId } : {}),
            judgeId,
            judgeName,
            criteriaScores: zeroScores,
            penalty: 0,
            penaltyReason: 'Artista o Grupo no se presentó',
            totalCriteria: 0,
            finalScore: 0,
            timestamp: item.createdAt,
            confirmed: false,
            didNotShow: true,
            idempotencyKey: item.idempotencyKey,
            syncStatus: item.status,
            syncError: item.error,
          };
          const identityIndex = findStateScoreIndex(this.state, currentScores, {
            roundId,
            dancerId,
            judgeId,
          });
          const idempotencyIndex = currentScores.findIndex(
            (s) => s.idempotencyKey === item.idempotencyKey
          );
          const targetIndex = idempotencyIndex >= 0 ? idempotencyIndex : identityIndex;
          if (targetIndex >= 0) {
            currentScores[targetIndex] = sub;
          } else {
            currentScores.push(sub);
          }
          scoresChanged = true;
        }
      }

      if (scoresChanged || dancersChanged) {
        this.state = {
          ...this.state,
          scores: currentScores,
          dancers: currentDancers,
        };
        this.notify();
      }
    } catch (err) {
      console.warn('Error cargando cola pendiente:', err);
    }
  }

  public async fetchRemoteState(): Promise<AppDatabaseState> {
    try {
      const res = await fetch('/api/state', {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      });

      if (res.status === 401) {
        // Not logged in yet: local state remains in use
        return this.state;
      }

      if (res.ok) {
        const remoteState: AppDatabaseState = await res.json();
        this.isServerHealthy = true;

        const prevMessagesCount = this.state.debateMessages?.length || 0;
        const prevScoresCount = this.state.scores?.length || 0;
        const prevVotesCount = this.state.podiumVotes?.length || 0;

        // Check if an admin message arrived
        if ((remoteState.debateMessages?.length || 0) > prevMessagesCount) {
          const newMessages = remoteState.debateMessages.slice(prevMessagesCount);
          const adminMsg = newMessages.find((m) => m.userRole === 'admin' || m.userRole === 'superadmin');
          if (adminMsg) {
            const { notificationService } = await import('./notifications');
            notificationService.notify(
              `Aviso Importante: ${adminMsg.userName}`,
              adminMsg.message,
              'admin_announcement'
            );
          }
        }

        // Check if a new podium vote was started or cast
        if ((remoteState.podiumVotes?.length || 0) > prevVotesCount) {
          const newVotes = remoteState.podiumVotes.slice(prevVotesCount);
          const latestVote = newVotes[newVotes.length - 1];
          if (latestVote) {
            const { notificationService } = await import('./notifications');
            const notifMsg = latestVote.approved
              ? `El Juez ${latestVote.judgeName} está conforme con el podio final de calificación`
              : `El Juez ${latestVote.judgeName} quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3`;
            notificationService.notify(
              'Deliberación de Podio Activa',
              notifMsg,
              'vote'
            );
          }
        }

        // MERGE REMOTE STATE WITH LOCAL PENDING QUEUE:
        // Remote state must NEVER overwrite or discard unconfirmed local operations!
        const allQueue = await this.syncQueue.getAll();
        const activePending = allQueue.filter(
          (i) =>
            (i.status === 'pending' || i.status === 'sending' || i.status === 'failed_terminal') &&
            // Una nota rechazada con 409 NO se reinyecta sobre el estado remoto: el
            // servidor conserva otra versión vigente (posiblemente una corrección de la
            // mesa de control) y el juez tiene que decidir cuál queda. Si se aplicara,
            // cada ciclo de sondeo de 2,5 s volvería a poner la nota rechazada por encima
            // de la del servidor, incluso después de que el juez la descartara.
            !isRejectedByConcurrency(i)
        );
        activePending.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

        let mergedScores = [...(remoteState.scores || [])];
        let mergedDancers = [...(remoteState.dancers || [])];

        for (const item of activePending) {
          if (item.type === 'submit_score' && item.payload?.submission) {
            const sub = item.payload.submission;
            const serverScore = mergedScores.find(
              (s) => s.idempotencyKey && s.idempotencyKey === item.idempotencyKey
            );
            if (serverScore) {
              if (item.status !== 'confirmed') {
                await this.syncQueue.markConfirmed(item.idempotencyKey, { score: serverScore });
              }
            } else {
              // Server has not confirmed this specific pending operation yet:
              // PRESERVE local pending score with confirmed: false, overriding any older server score for this dancer & judge
              const identityIndex = findStateScoreIndex(this.state, mergedScores, {
                roundId: sub.roundId,
                dancerId: sub.dancerId,
                judgeId: sub.judgeId,
              });
              const idempotencyIndex = mergedScores.findIndex(
                (s) => s.idempotencyKey === item.idempotencyKey
              );
              const idx = idempotencyIndex >= 0 ? idempotencyIndex : identityIndex;
              const pendingSub: ScoreSubmission = {
                ...sub,
                confirmed: false,
                idempotencyKey: item.idempotencyKey,
                syncStatus: item.status,
                syncError: item.error,
              };
              if (idx >= 0) {
                mergedScores[idx] = pendingSub;
              } else {
                mergedScores.push(pendingSub);
              }
            }
          } else if (item.type === 'mark_absent') {
            const { dancerId, judgeId, judgeName, criteriaIds = [], roundId } = item.payload;
            const serverScore = mergedScores.find(
              (s) => s.idempotencyKey && s.idempotencyKey === item.idempotencyKey
            );
            if (serverScore) {
              if (item.status !== 'confirmed') {
                await this.syncQueue.markConfirmed(item.idempotencyKey, { score: serverScore });
              }
            } else {
              const zeroScores: Record<string, number> = {};
              criteriaIds.forEach((cId: string) => {
                zeroScores[cId] = 0;
              });
              const pendingSub: ScoreSubmission = {
                id: `score-${item.idempotencyKey}`,
                dancerId,
                ...(roundId ? { roundId } : {}),
                judgeId,
                judgeName,
                criteriaScores: zeroScores,
                penalty: 0,
                penaltyReason: 'Artista o Grupo no se presentó',
                totalCriteria: 0,
                finalScore: 0,
                timestamp: item.createdAt,
                confirmed: false,
                didNotShow: true,
                idempotencyKey: item.idempotencyKey,
                syncStatus: item.status,
                syncError: item.error,
              };
              const identityIndex = findStateScoreIndex(this.state, mergedScores, {
                roundId,
                dancerId,
                judgeId,
              });
              const idempotencyIndex = mergedScores.findIndex(
                (s) => s.idempotencyKey === item.idempotencyKey
              );
              const idx = idempotencyIndex >= 0 ? idempotencyIndex : identityIndex;
              if (idx >= 0) {
                mergedScores[idx] = pendingSub;
              } else {
                mergedScores.push(pendingSub);
              }
            }
          }
        }

        this.state = {
          ...remoteState,
          scores: mergedScores,
          dancers: mergedDancers,
        };
        this.notify();
      }
    } catch {
      // In offline or standalone without server, use local state
      this.isServerHealthy = false;
    }
    return this.state;
  }

  /**
   * El juez decide no defender su nota y se queda con la versión vigente del servidor.
   *
   * Son dos pasos inseparables: retirar el ítem rechazado de la cola durable y recargar el
   * estado. Con solo uno de los dos la nota rechazada sobrevive: si se recarga sin
   * retirarla, el siguiente sondeo la vuelve a poner por encima de la del servidor; si se
   * retira sin recargar, la pantalla sigue mostrando la copia local rechazada.
   *
   * La nota no se pierde sin rastro: el servidor la registró en su bitácora de auditoría
   * (`score_conflict_detected`) con los valores que se intentó guardar.
   */
  public async discardRejectedScore(
    dancerId: string,
    judgeId: string,
    roundId?: string
  ): Promise<string[]> {
    const removedKeys = await this.syncQueue.removeRejectedItems(dancerId, judgeId, roundId);

    if (removedKeys.length > 0) {
      // El estado local guardaba la nota rechazada (escritura optimista). Como el juez
      // acaba de descartarla, sale de inmediato: si la recarga fallara por falta de red,
      // el juez no debe seguir viendo su nota rechazada como si fuera la vigente.
      const removed = new Set(removedKeys);
      const remainingScores = this.state.scores.filter((s) => {
        if (
          s.dancerId !== dancerId ||
          s.judgeId !== judgeId ||
          (roundId ? s.roundId !== roundId : Boolean(s.roundId))
        ) return true;
        if (s.idempotencyKey && removed.has(s.idempotencyKey)) return false;
        // Solo se descarta la copia local rechazada. Una nota que el servidor confirmó no
        // se toca, aunque conserve marcas de sincronización de cuando se envió.
        return s.confirmed === true || s.syncStatus !== 'failed_terminal';
      });

      if (remainingScores.length !== this.state.scores.length) {
        this.state = { ...this.state, scores: remainingScores };
        this.notify();
      }
    }

    await this.fetchRemoteState();
    return removedKeys;
  }

  /**
   * Última señal conocida de contacto con el servidor. Permite distinguir "no hay nota"
   * de "no se pudo preguntar al servidor" y no presentar lo primero como si fuera lo
   * segundo al resolver un conflicto.
   */
  public isServerReachable(): boolean {
    return this.isServerHealthy;
  }

  // --- Authentication (HttpOnly Cookie single strategy) ---

  public async login(
    username: string,
    password: string
  ): Promise<{ success: boolean; user?: User; error?: string }> {
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok || !data.success) {
        return { success: false, error: data.error || 'Credenciales inválidas' };
      }
      // Immediately fetch remote state now that session cookie is established
      await this.fetchRemoteState();
      return { success: true, user: data.user };
    } catch {
      return { success: false, error: 'No se pudo conectar con el servidor de autenticación' };
    }
  }

  public async logout(): Promise<void> {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
      });
    } catch {
      // ignore
    }
  }

  public async getCurrentUser(): Promise<User | null> {
    try {
      const res = await fetch('/api/auth/me', {
        headers: { Accept: 'application/json' },
        credentials: 'same-origin',
      });
      if (res.ok) {
        const data = await res.json();
        if (data.authenticated && data.user) {
          // Refresh state once confirmed
          await this.fetchRemoteState();
          return data.user;
        }
      }
    } catch {
      // offline
    }
    return null;
  }

  // --- Atomic Actions ---

  public async sendQueueItem(item: SyncQueueItem): Promise<SendQueueResult> {
    if (item.status === 'confirmed') {
      return { success: true };
    }

    if (this.inFlightRequests.has(item.idempotencyKey)) {
      return this.inFlightRequests.get(item.idempotencyKey)!;
    }

    const requestPromise = (async () => {
      await this.syncQueue.markSending(item.idempotencyKey);

      try {
        let res: Response;

        if (item.type === 'submit_score') {
          const submission = item.payload.submission;
          res = await fetch('/api/scores', {
            method: 'POST',
            headers: {
              ...this.getRequestHeaders(),
              'X-Idempotency-Key': item.idempotencyKey,
            },
            credentials: 'same-origin',
            body: JSON.stringify({ ...submission, idempotencyKey: item.idempotencyKey }),
          });
        } else if (item.type === 'mark_absent') {
          const { dancerId, judgeId, judgeName, criteriaIds, expectedRevision, roundId } = item.payload;
          res = await fetch('/api/scores/absent', {
            method: 'POST',
            headers: {
              ...this.getRequestHeaders(),
              'X-Idempotency-Key': item.idempotencyKey,
            },
            credentials: 'same-origin',
            body: JSON.stringify({
              dancerId,
              judgeId,
              judgeName,
              criteriaIds,
              expectedRevision,
              roundId,
              idempotencyKey: item.idempotencyKey,
            }),
          });
        } else {
          return { success: false, error: 'Tipo de operación desconocido' };
        }

        if (res.ok) {
          const data = await res.json();
          await this.syncQueue.markConfirmed(item.idempotencyKey, data);
          this.isServerHealthy = true;

          if (data.score) {
            const identityIndex = findStateScoreIndex(this.state, this.state.scores, {
              roundId: data.score.roundId,
              dancerId: data.score.dancerId,
              judgeId: data.score.judgeId,
            });
            const idempotencyIndex = this.state.scores.findIndex(
              (s) => s.idempotencyKey === item.idempotencyKey
            );
            const idx = idempotencyIndex >= 0 ? idempotencyIndex : identityIndex;
            const confirmedScore: ScoreSubmission = {
              ...data.score,
              confirmed: true,
              idempotencyKey: item.idempotencyKey,
              syncStatus: 'confirmed',
            };
            const updatedScores = [...this.state.scores];
            if (idx >= 0) {
              updatedScores[idx] = confirmedScore;
            } else {
              updatedScores.push(confirmedScore);
            }

            this.state = {
              ...this.state,
              scores: updatedScores,
              version: data.version || this.state.version,
            };
            this.notify();
          }
          return { success: true };
        }

        // Check status code: 400, 401, 403, 404, 409, 422 are terminal rejections
        const isTerminal =
          res.status === 400 || res.status === 401 || res.status === 403 || res.status === 404 || res.status === 409 || res.status === 422;
        const errData = await res.json().catch(() => ({ error: `Error del servidor HTTP ${res.status}` }));
        const errorMsg = errData.error || `HTTP ${res.status}`;

        if (isTerminal) {
          await this.syncQueue.markFailedTerminal(item.idempotencyKey, {
            statusCode: res.status,
            message: errorMsg,
          });
          const conflict: ScoreConflictPayload | undefined = errData?.conflict;
          if (conflict) {
            // El 409 no es un rechazo más: hay otra versión vigente de esta nota. Se
            // marca el ítem para que la fusión con el estado remoto respete esa versión
            // en lugar de pisarla con la nota rechazada.
            await this.syncQueue.markConflict(item.idempotencyKey, {
              scope: conflict.scope,
              dancerId: conflict.dancerId,
              judgeId: conflict.judgeId,
              roundId: conflict.roundId,
              expectedRevision: conflict.expectedRevision,
              currentRevision: conflict.currentRevision,
              detectedAt: new Date().toISOString(),
            });
          }
          const itemDancerId = item.payload.submission?.dancerId || item.payload.dancerId;
          const itemJudgeId = item.payload.submission?.judgeId || item.payload.judgeId;
          const itemRoundId = item.payload.submission?.roundId || item.payload.roundId;
          const identityIndex =
            itemDancerId && itemJudgeId
              ? findStateScoreIndex(this.state, this.state.scores, {
                  roundId: itemRoundId,
                  dancerId: itemDancerId,
                  judgeId: itemJudgeId,
                })
              : -1;
          const updated: ScoreSubmission[] = this.state.scores.map((s, index) =>
            s.idempotencyKey === item.idempotencyKey || index === identityIndex
              ? {
                  ...s,
                  syncStatus: 'failed_terminal' as const,
                  syncError: { statusCode: res.status, message: errorMsg, isTerminal: true },
                }
              : s
          );
          this.state = { ...this.state, scores: updated };
          this.notify();
          this.isServerHealthy = true;
          // Un 409 de concurrencia trae el estado vigente y lo que se intentó guardar.
          // Se propaga para que la interfaz muestre la diferencia y decida con el juez
          // delante, en vez de un error genérico que ocultaría el conflicto.
          return {
            success: false,
            error: errorMsg,
            isTerminal: true,
            conflict: errData?.conflict,
          };
        } else {
          await this.syncQueue.markAttemptFailed(item.idempotencyKey, {
            statusCode: res.status,
            message: errorMsg,
          });
          this.isServerHealthy = false;
          return { success: false, error: errorMsg, isTerminal: false };
        }
      } catch (networkErr: any) {
        this.isServerHealthy = false;
        const errorMsg = networkErr?.message || 'Error de conexión';
        await this.syncQueue.markAttemptFailed(item.idempotencyKey, {
          message: errorMsg,
        });
        return { success: false, error: errorMsg, isTerminal: false };
      }
    })();

    this.inFlightRequests.set(item.idempotencyKey, requestPromise);
    try {
      return await requestPromise;
    } finally {
      this.inFlightRequests.delete(item.idempotencyKey);
    }
  }

  public async processSyncQueue(): Promise<void> {
    if (this.isSyncing) return;
    this.isSyncing = true;
    try {
      const pendingItems = await this.syncQueue.getPendingItems();
      pendingItems.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime());

      let anyConfirmed = false;
      for (const item of pendingItems) {
        const result = await this.sendQueueItem(item);
        if (result.success) {
          anyConfirmed = true;
        } else if (!result.isTerminal) {
          // Transient network failure: don't bombard offline network; wait for next reconnect or poll
          break;
        }
      }
      if (anyConfirmed) {
        await this.fetchRemoteState();
      }
    } catch (err) {
      console.warn('Error procesando cola de sincronización:', err);
    } finally {
      this.isSyncing = false;
    }
  }

  public async submitScore(
    submission: Omit<ScoreSubmission, 'id' | 'timestamp' | 'confirmed'> & { id?: string; idempotencyKey?: string }
  ): Promise<ScoreSubmission> {
    const submissionDancer = this.state.dancers.find((d) => d.id === submission.dancerId);
    const resolvedRound = submissionDancer
      ? resolveScoringRound(
          this.state,
          submissionDancer.modalityId,
          submission.roundId,
          submissionDancer.categoryId
        )
      : undefined;
    const effectiveRoundId = submission.roundId || resolvedRound?.round?.id;
    // Optimistic local calculation
    let totalCriteria = submission.totalCriteria;
    let finalScore = submission.finalScore;
    let penalty = submission.penalty || 0;

    if (submission.didNotShow) {
      totalCriteria = 0;
      penalty = 0;
      finalScore = 0;
    } else {
      const dancer = this.state.dancers.find((d) => d.id === submission.dancerId);
      const category = this.state.categories.find((c) => c.id === dancer?.categoryId);
      const modality = category?.modalities.find((m) => m.id === dancer?.modalityId);
      const minScore = getEffectiveMinScore(this.state, category, modality);
      const effectiveMaxPenalty = getEffectiveMaxPenalty(this.state, category, modality);

      const criteriaVals = Object.values(submission.criteriaScores || {});
      const avg =
        criteriaVals.length > 0
          ? criteriaVals.reduce((a, b) => a + b, 0) / criteriaVals.length
          : submission.totalCriteria || minScore;

      const rawPenalty = submission.penalty || 0;
      if (rawPenalty < 0) {
        throw new Error('La penalización no puede ser un valor negativo.');
      }
      if (!hasMaxTwoDecimals(rawPenalty)) {
        throw new Error('La penalización no puede tener más de dos decimales.');
      }
      if (effectiveMaxPenalty === 0 && rawPenalty > 0) {
        throw new Error('Las penalizaciones positivas están deshabilitadas para esta categoría/modalidad.');
      }
      if (rawPenalty > effectiveMaxPenalty) {
        throw new Error(
          `La penalización (${rawPenalty.toFixed(2)}) supera el límite máximo permitido (${effectiveMaxPenalty.toFixed(2)}).`
        );
      }
      let effectiveMinPenalty = 0.30;
      if (this.state.rulesetVersions && this.state.rulesetVersions.length > 0) {
        const round = this.state.rounds?.find((r) => r.modalityId === dancer?.modalityId);
        const rvId = round?.rulesetVersionId || this.state.editions?.[0]?.activeRulesetVersionId;
        const rv = this.state.rulesetVersions.find((r) => r.id === rvId);
        if (rv?.penaltyPolicy?.minPenalty !== undefined) {
          effectiveMinPenalty = rv.penaltyPolicy.minPenalty;
        } else {
          effectiveMinPenalty = 0;
        }
      }

      if (rawPenalty > 0 && effectiveMinPenalty > 0 && rawPenalty < effectiveMinPenalty) {
        throw new Error(`La penalización mínima es ${effectiveMinPenalty.toFixed(2)} (o 0.00 sin penalización).`);
      }

      penalty = Math.round(rawPenalty * 100) / 100;
      totalCriteria = Math.round(avg * 100) / 100;
      const net = Math.round((totalCriteria - penalty) * 100) / 100;

      if (net < minScore) {
        throw new Error(
          `La penalización (${penalty.toFixed(2)}) reduce la nota por debajo del mínimo permitido (${minScore.toFixed(2)}). Penalización rechazada.`
        );
      }

      finalScore = net;
    }

    const idempotencyKey =
      submission.idempotencyKey ||
      this.syncQueue.generateIdempotencyKey(`score_${submission.judgeId}_${submission.dancerId}`);

    // Control de concurrencia optimista: se envía la revisión que el cliente tiene
    // cargada de esta calificación. Si el servidor tiene otra, responde 409 en lugar de
    // pisar en silencio. Si el cliente no tiene la nota, se espera revisión 0.
    const existingLocalIndex = findScoreIndex(
      this.state.scores,
      { roundId: effectiveRoundId, dancerId: submission.dancerId, judgeId: submission.judgeId },
      this.state.rounds,
      submissionDancer?.categoryId
    );
    const existingLocal =
      existingLocalIndex >= 0 ? this.state.scores[existingLocalIndex] : undefined;
    // Si quien llama trae la revisión que está viendo (el juez al elegir "reemplazar con
    // mi nota" en el diálogo de conflicto), esa es la que se envía: el estado local puede
    // haber quedado desactualizado por el rechazo mismo y daría un 409 sobre una versión
    // que el juez ya examinó. No debilita nada: el servidor sigue comparando y, ante una
    // corrección administrativa con revisión distinta, vuelve a responder 409.
    const explicitExpectedRevision =
      submission.expectedRevision !== undefined && Number.isFinite(Number(submission.expectedRevision))
        ? Number(submission.expectedRevision)
        : undefined;
    const expectedRevision = explicitExpectedRevision ?? existingLocal?.revision ?? 0;

    const optimisticSubmission: ScoreSubmission = {
      ...submission,
      ...(effectiveRoundId ? { roundId: effectiveRoundId } : {}),
      totalCriteria,
      penalty,
      finalScore,
      id: submission.id || `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      confirmed: false, // CRITICAL: NEVER MARK CONFIRMED UNTIL SERVER SAYS OK!
      idempotencyKey,
      syncStatus: 'pending',
      expectedRevision,
    };

    // EXIGENCIA DE DURABILIDAD:
    // Antes de modificar y notificar el estado local, exige que la operación quede escrita en almacenamiento durable.
    // Si el almacenamiento activo es MemoryQueueStorage (y no se ha configurado explícitamente modo no-durable de prueba)
    // o si IndexedDB no está disponible o falla, se rechaza la operación con un error claro y NO se deja la captura como guardada.
    if (!this.syncQueue.isDurable() && !this.syncQueue.allowsNonDurable()) {
      throw new Error(
        'Almacenamiento no duradero: se requiere IndexedDB para guardar calificaciones de forma segura sin conexión. Operación no guardada.'
      );
    }

    // Persist into durable offline sync queue FIRST.
    // If persistence fails (IndexedDB unavailable, quota exceeded, transaction aborted),
    // we throw immediately and MUST NOT leave the score visible as saved in state or localStorage.
    const queueItem = await this.syncQueue.enqueue(
      'submit_score',
      { submission: optimisticSubmission },
      idempotencyKey
    );

    // Update locally ONLY AFTER durable persistence succeeds
    const scoreToReplaceIndex = findScoreIndex(
      this.state.scores,
      { roundId: effectiveRoundId, dancerId: submission.dancerId, judgeId: submission.judgeId },
      this.state.rounds,
      submissionDancer?.categoryId
    );
    const filteredScores = this.state.scores.filter((_, index) => index !== scoreToReplaceIndex);
    this.state = {
      ...this.state,
      scores: [...filteredScores, optimisticSubmission],
      version: (this.state.version || 0) + 1,
    };
    this.notify();

    // Attempt to send immediately to server
    const sendResult = await this.sendQueueItem(queueItem);
    if (!sendResult.success && sendResult.isTerminal) {
      // Un 409 de concurrencia se propaga como error tipado para que la interfaz abra
      // el diálogo de comparación. Cualquier otro rechazo terminal sigue como texto.
      if (sendResult.conflict) {
        throw new ScoreConflictError(sendResult.error || 'Conflicto de concurrencia', sendResult.conflict);
      }
      throw new Error(sendResult.error);
    }

    const latest = this.state.scores.find(
      (s) =>
        s.idempotencyKey === idempotencyKey ||
        (s.dancerId === submission.dancerId &&
          s.judgeId === submission.judgeId &&
          s.roundId === effectiveRoundId)
    );
    return latest || optimisticSubmission;
  }

  public async setJudgeActiveDancer(
    judgeId: string,
    judgeName: string,
    dancerId: string,
    dancerName: string,
    categoryId: string,
    modalityId: string,
    roundId?: string
  ): Promise<void> {
    const existing = this.state.judgeActiveDancers?.[judgeId];
    // Se guarda el contexto para que el latido pueda refrescar el timestamp sin que el
    // llamador tenga que repetirlo en cada ciclo de sondeo.
    this.presenceContext = { dancerId, dancerName, categoryId, modalityId, roundId };
    if (
      existing &&
      existing.dancerId === dancerId &&
      existing.categoryId === categoryId &&
      existing.modalityId === modalityId &&
      existing.roundId === roundId
    ) {
      // No cambia de participante, pero aun asi hace falta el latido: el monitoreo
      // depende de saber que este juez sigue conectado.
      await this.sendPresenceHeartbeat();
      return;
    }

    const activePresences = {
      ...(this.state.judgeActiveDancers || {}),
      [judgeId]: {
        judgeId,
        judgeName,
        dancerId,
        dancerName,
        categoryId,
        modalityId,
        ...(roundId ? { roundId } : {}),
        timestamp: new Date().toISOString(),
      },
    };

    this.state = {
      ...this.state,
      judgeActiveDancers: activePresences,
    };
    this.notify();

    try {
      await fetch('/api/judge/presence', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ dancerId, dancerName, categoryId, modalityId, roundId }),
      });
      this.isServerHealthy = true;
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async markDancerAbsent(
    dancerId: string,
    judgeId: string,
    judgeName: string,
    criteriaIds: string[] = [],
    customIdempotencyKey?: string,
    roundId?: string
  ): Promise<void> {
    const dancer = this.state.dancers.find((item) => item.id === dancerId);
    const resolvedRound = dancer
      ? resolveScoringRound(this.state, dancer.modalityId, roundId, dancer.categoryId)
      : undefined;
    const effectiveRoundId = roundId || resolvedRound?.round?.id;
    const idempotencyKey =
      customIdempotencyKey || this.syncQueue.generateIdempotencyKey(`absent_${judgeId}_${dancerId}`);

    // EXIGENCIA DE DURABILIDAD:
    // Antes de modificar y notificar el estado local, exige que la operación quede escrita en almacenamiento durable.
    // Si el almacenamiento activo es MemoryQueueStorage (y no se ha configurado explícitamente modo no-durable de prueba)
    // o si IndexedDB no está disponible o falla, se rechaza la operación con un error claro y NO se deja la captura como guardada.
    if (!this.syncQueue.isDurable() && !this.syncQueue.allowsNonDurable()) {
      throw new Error(
        'Almacenamiento no duradero: se requiere IndexedDB para reportar ausencias de forma segura sin conexión. Operación no guardada.'
      );
    }

    const zeroCriteria: Record<string, number> = {};
    criteriaIds.forEach((cId) => {
      zeroCriteria[cId] = 0;
    });

    const newSubmission: ScoreSubmission = {
      id: `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dancerId,
      ...(effectiveRoundId ? { roundId: effectiveRoundId } : {}),
      judgeId,
      judgeName,
      criteriaScores: zeroCriteria,
      penalty: 0,
      penaltyReason: 'Artista o Grupo no se presentó',
      totalCriteria: 0,
      finalScore: 0,
      timestamp: new Date().toISOString(),
      confirmed: false, // CRITICAL: NEVER MARK CONFIRMED UNTIL SERVER SAYS OK!
      didNotShow: true,
      idempotencyKey,
      syncStatus: 'pending',
    };

    // F-01/F-08: la revisión que el juez vio viaja con la operación (también en la cola
    // offline). Sin ella, el servidor rechaza el reporte con 409 cuando ya existe nota,
    // porque no puede distinguir «no la he visto» de «la estoy pisando».
    const existingScoreIndex = findScoreIndex(
      this.state.scores,
      { roundId: effectiveRoundId, dancerId, judgeId },
      this.state.rounds,
      dancer?.categoryId
    );
    const existingScore =
      existingScoreIndex >= 0 ? this.state.scores[existingScoreIndex] : undefined;
    const expectedRevision = existingScore?.revision ?? 0;

    // Persist into durable offline sync queue FIRST
    const queueItem = await this.syncQueue.enqueue(
      'mark_absent',
      { dancerId, judgeId, judgeName, criteriaIds, expectedRevision, roundId: effectiveRoundId },
      idempotencyKey
    );

    // Update locally ONLY AFTER durable persistence succeeds
    const filteredScores = this.state.scores.filter((_, index) => index !== existingScoreIndex);

    this.state = {
      ...this.state,
      scores: [...filteredScores, newSubmission],
      version: (this.state.version || 0) + 1,
    };
    this.notify();

    const sendResult = await this.sendQueueItem(queueItem);
    if (!sendResult.success && sendResult.isTerminal) {
      throw new Error(sendResult.error);
    }
  }

  public async setOfficialAbsence(
    dancerId: string,
    confirmed: boolean,
    reason: string
  ): Promise<{ success: boolean; error?: string; dancer?: Dancer }> {
    try {
      const res = await fetch(`/api/dancers/${dancerId}/official-absence`, {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ confirmed, reason }),
      });
      const data = await res.json();
      if (!res.ok) {
        return { success: false, error: data.error || 'Error al actualizar ausencia oficial' };
      }
      if (data.dancer) {
        this.state = {
          ...this.state,
          dancers: this.state.dancers.map((d) => (d.id === dancerId ? data.dancer : d)),
          version: data.version || this.state.version,
        };
        this.notify();
      }
      return { success: true, dancer: data.dancer };
    } catch (err: any) {
      return { success: false, error: err.message || 'Error de conexión al registrar ausencia oficial' };
    }
  }

  public async updateScore(scoreId: string, updates: Partial<ScoreSubmission>): Promise<void> {
    try {
      const res = await fetch(`/api/scores/${scoreId}`, {
        method: 'PUT',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(updates),
      });
      if (res.ok) {
        const data = await res.json();
        const updatedScores = this.state.scores.map((s) => (s.id === scoreId ? data.score : s));
        this.state = { ...this.state, scores: updatedScores, version: data.version || this.state.version };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async deleteScore(scoreId: string): Promise<void> {
    try {
      const res = await fetch(`/api/scores/${scoreId}`, {
        method: 'DELETE',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
      });
      if (res.ok) {
        const updatedScores = this.state.scores.filter((s) => s.id !== scoreId);
        this.state = { ...this.state, scores: updatedScores };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async batchImportDancers(
    newDancers: Omit<Dancer, 'id'>[],
    newCategories?: Category[],
    updateDancers?: Array<Partial<Dancer> & { id: string }>
  ): Promise<{ success: boolean; count: number; createdDancersCount: number; updatedDancersCount?: number }> {
    try {
      const res = await fetch('/api/dancers/batch-import', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ newDancers, newCategories, updateDancers }),
      });
      if (res.ok) {
        const data = await res.json();
        await this.fetchRemoteState();
        return {
          success: true,
          count: data.count || newDancers.length,
          createdDancersCount: data.createdDancersCount || newDancers.length,
          updatedDancersCount: data.updatedDancersCount || 0,
        };
      }
      const errData = await res.json().catch(() => ({}));
      const msg = errData.error || `Error del servidor (${res.status})`;
      throw new Error(msg);
    } catch (err: unknown) {
      if (err instanceof Error && !err.message.startsWith('El lote') && !err.message.startsWith('newDancers')) {
        this.isServerHealthy = false;
      }
      throw err;
    }
  }

  public async addOrUpdateDancer(dancer: Dancer): Promise<void> {
    try {
      const res = await fetch('/api/dancers', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(dancer),
      });
      if (res.ok) {
        const exists = this.state.dancers.some((d) => d.id === dancer.id);
        const updated = exists
          ? this.state.dancers.map((d) => (d.id === dancer.id ? dancer : d))
          : [...this.state.dancers, dancer];
        this.state = { ...this.state, dancers: updated };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async deleteDancer(dancerId: string): Promise<void> {
    try {
      const res = await fetch(`/api/dancers/${dancerId}`, {
        method: 'DELETE',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
      });
      if (res.ok) {
        const updatedDancers = this.state.dancers.filter((d) => d.id !== dancerId);
        const updatedScores = this.state.scores.filter((s) => s.dancerId !== dancerId);
        this.state = { ...this.state, dancers: updatedDancers, scores: updatedScores };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async updateCategories(categories: Category[]): Promise<void> {
    /*
     * P1-17: una respuesta no-2xx no es un guardado. Antes se descartaba en silencio y la
     * UI seguía mostrando la configuración nueva como si el servidor la hubiera aceptado.
     */
    let res: Response;
    try {
      res = await fetch('/api/categories', {
        method: 'PUT',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ categories }),
      });
    } catch {
      this.isServerHealthy = false;
      throw new Error('Error de conexión con el servidor. No se guardaron las categorías.');
    }

    if (!res.ok) {
      const data = await res.json().catch(() => ({} as any));
      throw new Error(data.error || 'El servidor rechazó la actualización de categorías.');
    }

    this.state = { ...this.state, categories };
    this.notify();
  }

  public async updateCriteria(criteria: Criterion[]): Promise<void> {
    try {
      const res = await fetch('/api/criteria', {
        method: 'PUT',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ criteria }),
      });
      if (res.ok) {
        this.state = { ...this.state, criteria };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async updateUsers(users: (User & { newPassword?: string })[]): Promise<UserUpdateResult> {
    try {
      const res = await fetch('/api/users', {
        method: 'PUT',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ users }),
      });
      const data = await res.json();
      if (res.ok) {
        await this.fetchRemoteState();
        return {
          success: true,
          version: data.version,
          generatedCredentials: data.generatedCredentials,
        };
      }
      return { success: false, error: data.error };
    } catch {
      this.isServerHealthy = false;
      return { success: false, error: 'Error de conexión con el servidor' };
    }
  }

  public async createUser(userData: {
    name: string;
    username: string;
    role?: UserRole;
    judgeIndex?: number;
    password?: string;
  }): Promise<{ success: boolean; user?: User; initialPassword?: string; error?: string }> {
    try {
      const res = await fetch('/api/users', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(userData),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        await this.fetchRemoteState();
        return {
          success: true,
          user: data.user,
          initialPassword: data.initialPassword,
        };
      }
      return { success: false, error: data.error || 'Error al crear usuario' };
    } catch {
      this.isServerHealthy = false;
      return { success: false, error: 'Error de conexión con el servidor' };
    }
  }

  public async bootstrapSuperAdmin(adminData: {
    username: string;
    name: string;
    password: string;
    bootstrapSecret?: string;
  }): Promise<{ success: boolean; user?: User; error?: string }> {
    try {
      const { bootstrapSecret, ...bodyPayload } = adminData;
      const headers = this.getRequestHeaders();
      if (bootstrapSecret) {
        headers['X-Bootstrap-Secret'] = bootstrapSecret;
      }
      const res = await fetch('/api/auth/bootstrap-superadmin', {
        method: 'POST',
        headers,
        credentials: 'same-origin',
        body: JSON.stringify(bodyPayload),
      });
      const data = await res.json();
      if (res.ok && data.success) {
        return { success: true, user: data.user };
      }
      return { success: false, error: data.error || 'Error en el bootstrap de superadministrador' };
    } catch {
      return { success: false, error: 'Error de conexión con el servidor' };
    }
  }

  public async submitPodiumVote(vote: Omit<PodiumVote, 'id' | 'timestamp'>): Promise<void> {
    try {
      const res = await fetch('/api/podium/vote', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(vote),
      });
      if (res.ok) {
        const data = await res.json();
        const filtered = this.state.podiumVotes.filter(
          (v) =>
            !(
              v.judgeId === vote.judgeId &&
              (vote.roundId ? v.roundId === vote.roundId : !v.roundId && v.roundKey === vote.roundKey)
            )
        );
        this.state = {
          ...this.state,
          podiumVotes: [...filtered, data.vote],
        };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async clearDebateAlerts(): Promise<void> {
    try {
      const res = await fetch('/api/podium/clear-alerts', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
      });
      if (res.ok) {
        // Collect currently unapproved vote IDs to dismiss visually
        // NOTE: Vote data (approved: false) is NEVER modified!
        const unapprovedVoteIds = this.state.podiumVotes.filter((v) => !v.approved).map((v) => v.id);
        const currentDismissed = new Set(this.state.dismissedDebateVoteIds || []);
        unapprovedVoteIds.forEach((id) => currentDismissed.add(id));
        this.state = {
          ...this.state,
          dismissedDebateVoteIds: Array.from(currentDismissed),
        };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async sendDebateMessage(
    msg: {
      roundKey: string;
      roundId?: string;
      message: string;
      userId?: string;
      userName?: string;
      userRole?: any;
      isConvocation?: boolean;
    }
  ): Promise<void> {
    try {
      const res = await fetch('/api/debate/messages', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(msg),
      });
      if (res.ok) {
        const data = await res.json();
        this.state = {
          ...this.state,
          debateMessages: [...this.state.debateMessages, data.message],
        };
        this.notify();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async submitTieResolution(
    roundKey: string,
    resolution: Omit<TieResolutionRecord, 'resolvedAt' | 'recordedByUserId'>,
    roundId?: string
  ): Promise<TieResolutionRecord> {
    /*
     * P1-10: un `{success:false,error}` devuelto no es un guardado. La interfaz lo
     * ignoraba y anunciaba «Resolución Oficial ... Registrada» aunque el servidor hubiera
     * rechazado la operación (por ejemplo un 409 por resolución ya existente).
     */
    let res: Response;
    try {
      res = await fetch('/api/podium/tie-resolution', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ roundKey, roundId, resolution }),
      });
    } catch {
      this.isServerHealthy = false;
      throw new Error('Error de conexión con el servidor');
    }

    const data = await res.json().catch(() => ({} as any));
    if (!res.ok || !data.success) {
      throw new Error(data.error || 'Error al guardar resolución de empate');
    }

    this.state = {
      ...this.state,
      tieResolutions: {
        ...(this.state.tieResolutions || {}),
        [roundId || roundKey]: data.resolution,
      },
    };
    this.notify();
    return data.resolution;
  }

  public async updateCompetition(settings: CompetitionSettings): Promise<CompetitionSettings> {
    try {
      const res = await fetch('/api/competition', {
        method: 'PUT',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(settings),
      });
      if (res.ok) {
        const data = await res.json();
        this.state = {
          ...this.state,
          competition: data.competition,
          version: data.version || this.state.version,
        };
        this.notify();
        this.isServerHealthy = true;
        return data.competition;
      } else {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error || 'Error al actualizar configuración de competencia');
      }
    } catch (e: any) {
      if (e.message && e.message !== 'Failed to fetch') {
        throw e;
      }
      this.isServerHealthy = false;
      this.state = {
        ...this.state,
        competition: { ...(this.state.competition || {}), ...settings },
      };
      this.notify();
      return this.state.competition!;
    }
  }

  public async resetDatabase(options: {
    keepConfig?: boolean;
    forceReset?: boolean;
    reason?: string;
  } = {}): Promise<{
    forced: boolean;
    affectedRounds: Array<{ roundId: string; name: string; status: string }>;
  }> {
    try {
      const res = await fetch('/api/admin/reset', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(options),
      });
      if (res.ok) {
        const data = await res.json().catch(() => ({}));
        await this.fetchRemoteState();
        return {
          forced: data?.forced === true,
          affectedRounds: Array.isArray(data?.affectedRounds) ? data.affectedRounds : [],
        };
      }

      /*
       * Step 3I — F-04 (AC-3I-18): el reset puede rechazarse con 409
       * `reset_finality` cuando dejaría rondas oficializadas sin notas. Antes el
       * cliente se lo tragaba en silencio y la operación parecía haber funcionado.
       */
      const payload = await res.json().catch(() => ({}));
      const error = new Error(
        typeof payload?.error === 'string' ? payload.error : 'No se pudo reiniciar la base de datos.'
      ) as Error & {
        code?: string;
        affectedRounds?: Array<{ roundId: string; name: string; status: string }>;
      };
      error.code = payload?.code;
      error.affectedRounds = Array.isArray(payload?.conflict?.affectedRounds)
        ? payload.conflict.affectedRounds
        : Array.isArray(payload?.affectedRounds)
        ? payload.affectedRounds
        : [];
      throw error;
    } catch (error) {
      if (error instanceof TypeError) {
        // Fallo de red: el servidor no respondió.
        this.isServerHealthy = false;
      }
      throw error;
    }
  }

  public async restoreBackup(importedState: AppDatabaseState): Promise<void> {
    try {
      const res = await fetch('/api/admin/restore', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(importedState),
      });
      if (res.ok) {
        await this.fetchRemoteState();
      }
    } catch {
      this.isServerHealthy = false;
    }
  }

  public async createScoreReviewRequest(params: {
    scoreId: string;
    reason: string;
  }): Promise<{ success: boolean; request?: ScoreReviewRequest; error?: string }> {
    try {
      const res = await fetch('/api/scores/review-requests', {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify(params),
      });

      const data = await res.json().catch(() => ({}));

      if (res.ok && data.success) {
        const existing = this.state.scoreReviewRequests || [];
        this.state = {
          ...this.state,
          scoreReviewRequests: [...existing, data.request],
          version: data.version || this.state.version,
        };
        this.notify();
        return { success: true, request: data.request };
      }

      return {
        success: false,
        error: data.error || `Error ${res.status}: No se pudo crear la solicitud de revisión`,
      };
    } catch (err: any) {
      this.isServerHealthy = false;
      return {
        success: false,
        error: err.message || 'Error de conexión al enviar la solicitud de revisión',
      };
    }
  }

  public async getScoreReviewRequests(status?: ScoreReviewStatus): Promise<{
    success: boolean;
    requests?: ScoreReviewRequest[];
    error?: string;
  }> {
    try {
      const url = status ? `/api/scores/review-requests?status=${status}` : '/api/scores/review-requests';
      const res = await fetch(url, {
        method: 'GET',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        return { success: true, requests: data.requests };
      }

      return {
        success: false,
        error: data.error || 'Error al obtener solicitudes de revisión',
      };
    } catch (err: any) {
      this.isServerHealthy = false;
      return {
        success: false,
        error: err.message || 'Error de conexión al consultar solicitudes',
      };
    }
  }

  public async resolveScoreReviewRequest(
    id: string,
    status: 'approved' | 'rejected',
    resolutionNotes?: string
  ): Promise<{ success: boolean; request?: ScoreReviewRequest; error?: string }> {
    try {
      const res = await fetch(`/api/scores/review-requests/${id}/resolve`, {
        method: 'POST',
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        body: JSON.stringify({ status, resolutionNotes }),
      });

      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        const existing = this.state.scoreReviewRequests || [];
        const updated = existing.map((r) => (r.id === id ? data.request : r));
        this.state = {
          ...this.state,
          scoreReviewRequests: updated,
          version: data.version || this.state.version,
        };
        this.notify();
        return { success: true, request: data.request };
      }

      return {
        success: false,
        error: data.error || `Error ${res.status}: No se pudo resolver la solicitud`,
      };
    } catch (err: any) {
      this.isServerHealthy = false;
      return {
        success: false,
        error: err.message || 'Error de conexión al resolver la solicitud',
      };
    }
  }

  // ==========================================================================
  // STEP 3F: ADMINISTRACIÓN DE RONDAS (ciclo de vida, panel, quórum, avance)
  // ==========================================================================

  /**
   * Petición de mutación de ronda.
   *
   * Envía `expectedVersion` cuando el operador lo conoce: el servidor rechaza
   * con 409 `round_version` un token obsoleto en lugar de sobrescribir en
   * silencio. La UI 3F SIEMPRE lo envía.
   */
  private async roundRequest<T = any>(
    method: 'GET' | 'POST' | 'PUT' | 'DELETE',
    path: string,
    body?: unknown,
    expectedVersion?: number
  ): Promise<T> {
    const payload: Record<string, unknown> =
      body && typeof body === 'object' ? { ...(body as Record<string, unknown>) } : {};
    if (typeof expectedVersion === 'number') {
      payload.expectedVersion = expectedVersion;
    }

    let res: Response;
    try {
      res = await fetch(path, {
        method,
        headers: this.getRequestHeaders(),
        credentials: 'same-origin',
        ...(method === 'GET' ? {} : { body: JSON.stringify(payload) }),
      });
    } catch {
      this.isServerHealthy = false;
      throw new Error('Error de conexión con el servidor');
    }

    const data: any = await res.json().catch(() => ({}));

    if (!res.ok) {
      if (data?.code === 'round_version_conflict' && data?.conflict) {
        throw new RoundVersionConflictError(
          data.error || 'Conflicto de concurrencia: la ronda cambió.',
          data.conflict as RoundVersionConflictPayload
        );
      }
      if (data?.code === 'round_content_conflict' && data?.conflict) {
        throw new RoundContentConflictError(
          data.error || 'La ronda tiene calificaciones que le pertenecen.',
          data.conflict as RoundContentConflictPayload
        );
      }
      throw new Error(data?.error || `Error ${res.status}: no se pudo completar la operación`);
    }

    return data as T;
  }

  public async listRounds(filters?: {
    modalityId?: string;
    status?: string;
    rulesetVersionId?: string;
  }): Promise<{ rounds: Round[]; total: number }> {
    const params = new URLSearchParams();
    if (filters?.modalityId) params.set('modalityId', filters.modalityId);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.rulesetVersionId) params.set('rulesetVersionId', filters.rulesetVersionId);
    const query = params.toString();
    return this.roundRequest('GET', `/api/rounds${query ? `?${query}` : ''}`);
  }

  public async getRound(roundId: string): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>('GET', `/api/rounds/${roundId}`);
    return data.round;
  }

  public async createRound(payload: {
    modalityId: string;
    name: string;
    type?: string;
    categoryId?: string;
    sequenceOrder?: number;
    qualifyingSlots?: number;
    judgePanel?: { assignedJudgeIds?: string[]; quorum?: any };
  }): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>('POST', '/api/rounds', payload);
    return data.round;
  }

  public async updateRound(
    roundId: string,
    payload: {
      name?: string;
      sequenceOrder?: number;
      qualifyingSlots?: number;
      scheduledStartTime?: string;
      actualStartTime?: string;
      metadata?: Record<string, unknown>;
    },
    expectedVersion?: number
  ): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>(
      'PUT',
      `/api/rounds/${roundId}`,
      payload,
      expectedVersion
    );
    return data.round;
  }

  public async deleteRound(roundId: string, expectedVersion?: number): Promise<void> {
    await this.roundRequest('DELETE', `/api/rounds/${roundId}`, undefined, expectedVersion);
  }

  public async updateRoundPanel(
    roundId: string,
    payload: {
      assignedJudgeIds?: string[];
      authorizedPenaltyJudgeIds?: string[];
      headJudgeId?: string;
      quorum?: any;
    },
    expectedVersion?: number
  ): Promise<any> {
    const data = await this.roundRequest<{ panel: any }>(
      'PUT',
      `/api/rounds/${roundId}/panel`,
      payload,
      expectedVersion
    );
    return data.panel;
  }

  public async lockRoundPanel(roundId: string, expectedVersion?: number): Promise<void> {
    await this.roundRequest('POST', `/api/rounds/${roundId}/panel/lock`, {}, expectedVersion);
  }

  public async updateRoundQuorum(
    roundId: string,
    quorum: { mode: string; minJudgeCount?: number; minPanelPercentage?: number },
    expectedVersion?: number
  ): Promise<any> {
    const data = await this.roundRequest<{ quorum: any }>(
      'PUT',
      `/api/rounds/${roundId}/quorum`,
      { quorum },
      expectedVersion
    );
    return data.quorum;
  }

  public async markRoundReady(roundId: string, expectedVersion?: number): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>(
      'POST',
      `/api/rounds/${roundId}/ready`,
      {},
      expectedVersion
    );
    return data.round;
  }

  public async markRoundDraft(roundId: string, expectedVersion?: number): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>(
      'POST',
      `/api/rounds/${roundId}/draft`,
      {},
      expectedVersion
    );
    return data.round;
  }

  public async openRound(roundId: string, expectedVersion?: number): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>(
      'POST',
      `/api/rounds/${roundId}/open`,
      {},
      expectedVersion
    );
    return data.round;
  }

  public async closeRound(
    roundId: string,
    payload?: { forceClose?: boolean; overrideReason?: string },
    expectedVersion?: number
  ): Promise<any> {
    return this.roundRequest(
      'POST',
      `/api/rounds/${roundId}/close`,
      payload || {},
      expectedVersion
    );
  }

  public async finalizeRound(roundId: string, expectedVersion?: number): Promise<any> {
    return this.roundRequest('POST', `/api/rounds/${roundId}/finalize`, {}, expectedVersion);
  }

  public async reopenRound(roundId: string, reason: string, expectedVersion?: number): Promise<Round> {
    const data = await this.roundRequest<{ round: Round }>(
      'POST',
      `/api/rounds/${roundId}/reopen`,
      { reason },
      expectedVersion
    );
    return data.round;
  }

  public async emergencyQuorumOverride(
    roundId: string,
    reason: string,
    expectedVersion?: number
  ): Promise<any> {
    return this.roundRequest(
      'POST',
      `/api/rounds/${roundId}/emergency-quorum-override`,
      { reason },
      expectedVersion
    );
  }

  public async getRoundQualification(roundId: string): Promise<RoundQualificationResponse> {
    return this.roundRequest<RoundQualificationResponse>(
      'GET',
      `/api/rounds/${roundId}/qualification`
    );
  }

}

export { ApiService };
export const api = new ApiService();
