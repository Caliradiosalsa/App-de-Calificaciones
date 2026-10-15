/**
 * API client and resilient synchronization engine.
 * Syncs with the Express backend (/api/*) and maintains LocalStorage persistence
 * so judges can continue without interruption even if WiFi drops in the hall.
 */

import {
  AppDatabaseState,
  ScoreSubmission,
  Dancer,
  Category,
  Criterion,
  User,
  PodiumVote,
  DebateMessage,
  INITIAL_CATEGORIES,
  INITIAL_CRITERIA,
  INITIAL_DANCERS,
  INITIAL_USERS,
} from '../types/scoring';

const LOCAL_STORAGE_KEY = 'danza_juez_db_v1';

export function getInitialState(): AppDatabaseState {
  try {
    const raw = localStorage.getItem(LOCAL_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.categories) && Array.isArray(parsed.users)) {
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
    version: 1,
  };
}

export function saveLocalState(state: AppDatabaseState): void {
  try {
    localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(state));
  } catch (err) {
    console.warn('Could not save to local storage:', err);
  }
}

class ApiService {
  private state: AppDatabaseState = getInitialState();
  private listeners: Set<(state: AppDatabaseState) => void> = new Set();
  private syncTimer: number | null = null;
  private isServerHealthy = true;

  constructor() {
    this.initSync();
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

  private async initSync() {
    // Initial fetch from backend
    await this.fetchRemoteState();

    // Start background sync poll every 2.5 seconds
    if (typeof window !== 'undefined') {
      this.syncTimer = window.setInterval(() => {
        this.fetchRemoteState();
      }, 2500);
    }
  }

  public async fetchRemoteState(): Promise<AppDatabaseState> {
    try {
      const res = await fetch('/api/state', {
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const remoteState: AppDatabaseState = await res.json();
        this.isServerHealthy = true;

        const prevMessagesCount = this.state.debateMessages?.length || 0;
        const prevScoresCount = this.state.scores?.length || 0;
        const prevVotesCount = this.state.podiumVotes?.length || 0;

        const isNewer =
          (remoteState.version || 0) > (this.state.version || 0) ||
          (remoteState.scores?.length || 0) !== prevScoresCount ||
          (remoteState.debateMessages?.length || 0) !== prevMessagesCount ||
          (remoteState.podiumVotes?.length || 0) !== prevVotesCount;

        if (isNewer) {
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

          this.state = remoteState;
          this.notify();
        }
      }
    } catch {
      // In offline or standalone without server, use local state seamlessly
      this.isServerHealthy = false;
    }
    return this.state;
  }

  public async syncWithServer(updatedState: AppDatabaseState): Promise<void> {
    updatedState.version = (updatedState.version || 0) + 1;
    this.state = updatedState;
    this.notify();

    try {
      await fetch('/api/state', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updatedState),
      });
      this.isServerHealthy = true;
    } catch {
      this.isServerHealthy = false;
    }
  }

  // --- Actions ---

  public async submitScore(submission: Omit<ScoreSubmission, 'id' | 'timestamp' | 'confirmed'>): Promise<ScoreSubmission> {
    let totalCriteria = submission.totalCriteria;
    let finalScore = submission.finalScore;
    let penalty = submission.penalty || 0;

    if (submission.didNotShow) {
      totalCriteria = 0;
      penalty = 0;
      finalScore = 0;
    } else {
      // Centrally verify and compute criteria average
      const criteriaVals = Object.values(submission.criteriaScores || {});
      const avg =
        criteriaVals.length > 0
          ? criteriaVals.reduce((a, b) => a + b, 0) / criteriaVals.length
          : submission.totalCriteria || 5.0;

      penalty = Math.max(0, Math.min(3.0, Math.round((submission.penalty || 0) * 100) / 100));
      totalCriteria = Math.round(avg * 100) / 100;

      // Centralized API rule: Net score is criteria average minus penalty,
      // strictly clamped between 5.00 and 10.00
      const net = Math.round((totalCriteria - penalty) * 100) / 100;
      finalScore = Math.min(10.0, Math.max(5.0, net));
    }

    const newSubmission: ScoreSubmission = {
      ...submission,
      totalCriteria,
      penalty,
      finalScore,
      id: `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      confirmed: true,
    };

    // Filter out previous submission by the same judge for this dancer (replace or update)
    const filteredScores = this.state.scores.filter(
      (s) => !(s.dancerId === submission.dancerId && s.judgeId === submission.judgeId)
    );

    const updatedState: AppDatabaseState = {
      ...this.state,
      scores: [...filteredScores, newSubmission],
    };

    await this.syncWithServer(updatedState);
    return newSubmission;
  }

  public async setJudgeActiveDancer(
    judgeId: string,
    judgeName: string,
    dancerId: string,
    dancerName: string,
    categoryId: string,
    modalityId: string
  ): Promise<void> {
    const existing = this.state.judgeActiveDancers?.[judgeId];
    if (
      existing &&
      existing.dancerId === dancerId &&
      existing.categoryId === categoryId &&
      existing.modalityId === modalityId
    ) {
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
        timestamp: new Date().toISOString(),
      },
    };

    const updatedState: AppDatabaseState = {
      ...this.state,
      judgeActiveDancers: activePresences,
    };

    await this.syncWithServer(updatedState);
  }

  public async markDancerAbsent(
    dancerId: string,
    judgeId: string,
    judgeName: string,
    criteriaIds: string[] = []
  ): Promise<void> {
    const updatedDancers = this.state.dancers.map((d) =>
      d.id === dancerId ? { ...d, didNotShow: true } : d
    );

    const zeroCriteria: Record<string, number> = {};
    criteriaIds.forEach((cId) => {
      zeroCriteria[cId] = 0;
    });

    const newSubmission: ScoreSubmission = {
      id: `score-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      dancerId,
      judgeId,
      judgeName,
      criteriaScores: zeroCriteria,
      penalty: 0,
      penaltyReason: 'Artista o Grupo no se presentó',
      totalCriteria: 0,
      finalScore: 0,
      timestamp: new Date().toISOString(),
      confirmed: true,
      didNotShow: true,
    };

    const filteredScores = this.state.scores.filter(
      (s) => !(s.dancerId === dancerId && s.judgeId === judgeId)
    );

    await this.syncWithServer({
      ...this.state,
      dancers: updatedDancers,
      scores: [...filteredScores, newSubmission],
    });
  }

  public async updateScore(scoreId: string, updates: Partial<ScoreSubmission>): Promise<void> {
    const updatedScores = this.state.scores.map((s) => {
      if (s.id !== scoreId) return s;
      const merged = { ...s, ...updates };
      if (merged.didNotShow) {
        merged.totalCriteria = 0;
        merged.penalty = 0;
        merged.finalScore = 0;
      } else {
        const criteriaVals = Object.values(merged.criteriaScores || {});
        const avg =
          criteriaVals.length > 0
            ? criteriaVals.reduce((a, b) => a + b, 0) / criteriaVals.length
            : merged.totalCriteria || 5.0;
        const penalty = Math.max(0, Math.min(3.0, Math.round((merged.penalty || 0) * 100) / 100));
        const totalCriteria = Math.round(avg * 100) / 100;
        const net = Math.round((totalCriteria - penalty) * 100) / 100;
        merged.totalCriteria = totalCriteria;
        merged.penalty = penalty;
        merged.finalScore = Math.min(10.0, Math.max(5.0, net));
      }
      return merged;
    });
    await this.syncWithServer({ ...this.state, scores: updatedScores });
  }

  public async deleteScore(scoreId: string): Promise<void> {
    const updatedScores = this.state.scores.filter((s) => s.id !== scoreId);
    await this.syncWithServer({ ...this.state, scores: updatedScores });
  }

  public async batchImportDancers(newDancers: Omit<Dancer, 'id'>[], newCategories?: Category[]): Promise<void> {
    const existingDancers = [...this.state.dancers];
    const categoriesMap = new Map(this.state.categories.map((c) => [c.id, c]));

    if (newCategories) {
      newCategories.forEach((nc) => {
        if (!categoriesMap.has(nc.id)) {
          categoriesMap.set(nc.id, nc);
        } else {
          // Merge modalities
          const existing = categoriesMap.get(nc.id)!;
          const modMap = new Map(existing.modalities.map((m) => [m.id, m]));
          nc.modalities.forEach((m) => modMap.set(m.id, m));
          existing.modalities = Array.from(modMap.values());
        }
      });
    }

    const createdDancers: Dancer[] = newDancers.map((d, index) => ({
      ...d,
      id: `dan-${Date.now()}-${index}-${Math.random().toString(36).slice(2, 6)}`,
    }));

    await this.syncWithServer({
      ...this.state,
      categories: Array.from(categoriesMap.values()),
      dancers: [...existingDancers, ...createdDancers],
    });
  }

  public async addOrUpdateDancer(dancer: Dancer): Promise<void> {
    const exists = this.state.dancers.some((d) => d.id === dancer.id);
    const updated = exists
      ? this.state.dancers.map((d) => (d.id === dancer.id ? dancer : d))
      : [...this.state.dancers, dancer];
    await this.syncWithServer({ ...this.state, dancers: updated });
  }

  public async deleteDancer(dancerId: string): Promise<void> {
    const updatedDancers = this.state.dancers.filter((d) => d.id !== dancerId);
    const updatedScores = this.state.scores.filter((s) => s.dancerId !== dancerId);
    await this.syncWithServer({ ...this.state, dancers: updatedDancers, scores: updatedScores });
  }

  public async updateCategories(categories: Category[]): Promise<void> {
    await this.syncWithServer({ ...this.state, categories });
  }

  public async updateCriteria(criteria: Criterion[]): Promise<void> {
    await this.syncWithServer({ ...this.state, criteria });
  }

  public async updateUsers(users: User[]): Promise<void> {
    await this.syncWithServer({ ...this.state, users });
  }

  public async submitPodiumVote(vote: Omit<PodiumVote, 'id' | 'timestamp'>): Promise<void> {
    const newVote: PodiumVote = {
      ...vote,
      id: `vote-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    const filtered = this.state.podiumVotes.filter(
      (v) => !(v.roundKey === vote.roundKey && v.judgeId === vote.judgeId)
    );
    await this.syncWithServer({
      ...this.state,
      podiumVotes: [...filtered, newVote],
    });
  }

  public async clearDebateAlerts(): Promise<void> {
    const updatedVotes = this.state.podiumVotes.map((v) =>
      !v.approved ? { ...v, approved: true } : v
    );
    await this.syncWithServer({
      ...this.state,
      podiumVotes: updatedVotes,
    });
  }

  public async sendDebateMessage(msg: Omit<DebateMessage, 'id' | 'timestamp'>): Promise<void> {
    const newMsg: DebateMessage = {
      ...msg,
      id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
    };
    await this.syncWithServer({
      ...this.state,
      debateMessages: [...this.state.debateMessages, newMsg],
    });
  }

  public async resetDatabase(options: { keepConfig?: boolean } = {}): Promise<void> {
    let freshState: AppDatabaseState;
    if (options.keepConfig) {
      freshState = {
        ...this.state,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: (this.state.version || 0) + 1,
      };
    } else {
      freshState = {
        users: INITIAL_USERS,
        categories: INITIAL_CATEGORIES,
        criteria: INITIAL_CRITERIA,
        dancers: INITIAL_DANCERS,
        scores: [],
        podiumVotes: [],
        debateMessages: [],
        version: 1,
      };
    }
    await this.syncWithServer(freshState);
  }

  public async restoreBackup(importedState: AppDatabaseState): Promise<void> {
    await this.syncWithServer({ ...importedState, version: (this.state.version || 0) + 1 });
  }
}

export const api = new ApiService();
