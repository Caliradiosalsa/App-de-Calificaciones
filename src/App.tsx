/**
 * DanzaJuez Pro - PWA Dance Scoring System
 * Main application component.
 */

import { useState, useEffect, useCallback } from 'react';
import {
  User,
  Category,
  Criterion,
  Dancer,
  ScoreSubmission,
  PodiumVote,
  DebateMessage,
  AppDatabaseState,
} from './types/scoring';
import { api } from './services/api';
import { Header } from './components/Header';
import { LoginModal } from './components/LoginModal';
import { CategoryModalitySelector } from './components/CategoryModalitySelector';
import { ScoringSheet } from './components/ScoringSheet';
import { PodiumView } from './components/PodiumView';
import { AdminPanel } from './components/AdminPanel';
import { SuperAdminPanel } from './components/SuperAdminPanel';
import { UniversalImporterModal } from './components/UniversalImporterModal';
import { NotificationToast } from './components/NotificationToast';

export default function App() {
  const [dbState, setDbState] = useState<AppDatabaseState>(api.getState());
  const [currentUser, setCurrentUser] = useState<User | null>(null);

  // Active view tab: 'categories' | 'scoring' | 'podium' | 'admin' | 'superadmin'
  const [activeTab, setActiveTab] = useState<'categories' | 'scoring' | 'podium' | 'admin' | 'superadmin'>('categories');

  // Currently selected round: categoryId & modalityId
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const [selectedModalityId, setSelectedModalityId] = useState<string>('');

  // Importer modal
  const [isImporterOpen, setIsImporterOpen] = useState(false);

  // Live ticker to evaluate 30-second expiry of debate request alerts
  const [currentTime, setCurrentTime] = useState<number>(Date.now());

  useEffect(() => {
    const timer = setInterval(() => {
      setCurrentTime(Date.now());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Filter active debate requests: unapproved and under 30 seconds old
  const activeDebateVotes = dbState.podiumVotes.filter((v) => {
    if (v.approved) return false;
    if (!v.timestamp) return true;
    const voteAgeMs = currentTime - new Date(v.timestamp).getTime();
    return voteAgeMs < 30000;
  });

  // Subscribe to live state updates from ApiService
  useEffect(() => {
    const unsubscribe = api.subscribe((newState) => {
      setDbState(newState);
      // Auto-select initial category & modality if not yet selected
      if (!selectedCategoryId && newState.categories.length > 0) {
        setSelectedCategoryId(newState.categories[0].id);
        if (newState.categories[0].modalities.length > 0) {
          setSelectedModalityId(newState.categories[0].modalities[0].id);
        }
      }
    });
    return () => unsubscribe();
  }, [selectedCategoryId]);

  // Persist logged user in session
  useEffect(() => {
    const savedUser = sessionStorage.getItem('danza_current_user');
    if (savedUser) {
      try {
        const parsed = JSON.parse(savedUser);
        setCurrentUser(parsed);
        if (parsed.role === 'admin') setActiveTab('admin');
        else if (parsed.role === 'superadmin') setActiveTab('superadmin');
        else setActiveTab('categories');
      } catch {
        // ignore
      }
    }
  }, []);

  const handleLogin = (user: User) => {
    setCurrentUser(user);
    sessionStorage.setItem('danza_current_user', JSON.stringify(user));
    if (user.role === 'admin') {
      setActiveTab('admin');
    } else if (user.role === 'superadmin') {
      setActiveTab('superadmin');
    } else {
      setActiveTab('categories');
    }
  };

  const handleLogout = () => {
    setCurrentUser(null);
    sessionStorage.removeItem('danza_current_user');
  };

  const handleSelectRound = (catId: string, modId: string) => {
    setSelectedCategoryId(catId);
    setSelectedModalityId(modId);
    if (currentUser?.role === 'judge') {
      setActiveTab('scoring');
    }
  };

  // Find active Category and Modality objects
  const activeCategory =
    dbState.categories.find((c) => c.id === selectedCategoryId) ||
    dbState.categories[0];

  const activeModality =
    activeCategory?.modalities.find((m) => m.id === selectedModalityId) ||
    activeCategory?.modalities[0];

  // Round name label for header
  const selectedRoundName =
    activeCategory && activeModality
      ? `${activeCategory.name} - ${activeModality.name}`
      : undefined;

  // Dancers in active category and modality
  const activeDancers = dbState.dancers.filter(
    (d) => d.categoryId === activeCategory?.id && d.modalityId === activeModality?.id
  );

  // Stable callback for active dancer presence
  const handleSetActiveDancer = useCallback(
    async (dancerId: string, dancerName: string) => {
      if (!currentUser || !activeCategory || !activeModality) return;
      await api.setJudgeActiveDancer(
        currentUser.id,
        currentUser.name,
        dancerId,
        dancerName,
        activeCategory.id,
        activeModality.id
      );
    },
    [currentUser?.id, currentUser?.name, activeCategory?.id, activeModality?.id]
  );

  return (
    <div className="min-h-screen max-w-full overflow-x-hidden bg-slate-950 text-slate-100 flex flex-col font-sans">
      {/* Global In-App Notification Toast */}
      <NotificationToast />

      {/* If not logged in, show Login Modal */}
      {!currentUser && (
        <LoginModal users={dbState.users} onLogin={handleLogin} />
      )}

      {/* Main Header */}
      <Header
        currentUser={currentUser}
        activeTab={activeTab}
        setActiveTab={setActiveTab}
        onLogout={handleLogout}
        selectedRoundName={selectedRoundName}
      />

      {/* Global Debate Alert Banner for SuperAdmin, Admin, and Judges when debate requested */}
      {currentUser && activeDebateVotes.length > 0 && (
        <div className="bg-gradient-to-r from-rose-950 via-slate-900 to-rose-950 border-b border-rose-500/60 px-3 sm:px-6 py-2.5 shadow-lg z-30 animate-in fade-in">
          <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-start sm:items-center justify-between gap-2.5">
            <div className="flex items-start sm:items-center gap-2.5 text-xs">
              <span className="w-2.5 h-2.5 rounded-full bg-rose-500 shrink-0 mt-1 sm:mt-0 animate-ping" />
              <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2 text-white">
                <span className="font-black text-rose-400 uppercase tracking-wide text-[10px] sm:text-xs shrink-0">
                  🚨 Solicitud de Debate de Podio:
                </span>
                {activeDebateVotes.map((v) => {
                  const remainingSecs = v.timestamp
                    ? Math.max(0, Math.ceil((30000 - (currentTime - new Date(v.timestamp).getTime())) / 1000))
                    : 30;
                  return (
                    <span key={v.id} className="font-semibold text-xs text-slate-100 flex flex-wrap items-center gap-1.5">
                      <span>
                        El Juez <strong className="text-amber-300 font-extrabold">{v.judgeName}</strong> quiere debatir acerca del podio final de calificación, puestos 1, 2 y 3.
                      </span>
                      {v.notes && <em className="text-slate-300 ml-1">"{v.notes}"</em>}
                      <span className="px-2 py-0.5 rounded-full bg-rose-900/80 border border-rose-700 text-rose-200 text-[10px] font-mono font-bold shrink-0">
                        ⏱️ {remainingSecs}s
                      </span>
                    </span>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center gap-2 w-full sm:w-auto shrink-0 justify-end self-end sm:self-auto">
              <button
                onClick={() => {
                  const activeDisagreedVote = activeDebateVotes[0];
                  if (activeDisagreedVote) {
                    const [catId, modId] = activeDisagreedVote.roundKey.split('_');
                    if (catId && modId) {
                      setSelectedCategoryId(catId);
                      setSelectedModalityId(modId);
                    }
                  }
                  setActiveTab('podium');
                }}
                className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black transition flex items-center justify-center gap-1 shadow-md active:scale-95"
              >
                <span>Ver Mesa de Debate</span>
              </button>

              {(currentUser.role === 'admin' || currentUser.role === 'superadmin') && (
                <button
                  onClick={async () => {
                    await api.clearDebateAlerts();
                  }}
                  className="px-3 py-1.5 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold transition flex items-center justify-center gap-1 shadow-md active:scale-95"
                  title="Remover alerta de debate para todos los jueces"
                >
                  <span>✕ Remover Alerta para Todos</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Main View Router */}
      <main className="flex-1">
        {activeTab === 'categories' && currentUser && (
          <CategoryModalitySelector
            categories={dbState.categories}
            dancers={dbState.dancers}
            scores={dbState.scores}
            currentUser={currentUser}
            onSelectRound={handleSelectRound}
            selectedCategoryId={selectedCategoryId}
            selectedModalityId={selectedModalityId}
          />
        )}

        {activeTab === 'scoring' && currentUser && activeCategory && activeModality && (
          <ScoringSheet
            category={activeCategory}
            modality={activeModality}
            dancers={activeDancers}
            criteria={dbState.criteria}
            currentUser={currentUser}
            existingScores={dbState.scores}
            judgeActiveDancers={dbState.judgeActiveDancers}
            onSetActiveDancer={handleSetActiveDancer}
            onSubmitScore={async (sub) => {
              await api.submitScore(sub);
            }}
            onMarkAbsent={async (dancerId) => {
              const activeCritIds = dbState.criteria.filter((c) => c.active).map((c) => c.id);
              await api.markDancerAbsent(dancerId, currentUser.id, currentUser.name, activeCritIds);
            }}
            onGoToPodium={() => setActiveTab('podium')}
            onBackToCategories={() => setActiveTab('categories')}
          />
        )}

        {activeTab === 'podium' && currentUser && activeCategory && activeModality && (
          <PodiumView
            categories={dbState.categories}
            dancers={dbState.dancers}
            scores={dbState.scores}
            users={dbState.users}
            podiumVotes={dbState.podiumVotes}
            debateMessages={dbState.debateMessages}
            currentUser={currentUser}
            onVote={async (approved, notes) => {
              await api.submitPodiumVote({
                roundKey: `${activeCategory.id}_${activeModality.id}`,
                judgeId: currentUser.id,
                judgeName: currentUser.name,
                approved,
                notes,
              });
            }}
            onSendMessage={async (text) => {
              await api.sendDebateMessage({
                roundKey: `${activeCategory.id}_${activeModality.id}`,
                userId: currentUser.id,
                userName: currentUser.name,
                userRole: currentUser.role,
                message: text,
              });
            }}
            selectedCategoryId={activeCategory.id}
            selectedModalityId={activeModality.id}
            onSelectRound={(catId, modId) => {
              setSelectedCategoryId(catId);
              setSelectedModalityId(modId);
            }}
          />
        )}

        {activeTab === 'admin' && (
          <AdminPanel
            categories={dbState.categories}
            criteria={dbState.criteria}
            dancers={dbState.dancers}
            scores={dbState.scores}
            users={dbState.users}
            onUpdateCategories={async (cats) => api.updateCategories(cats)}
            onUpdateCriteria={async (crits) => api.updateCriteria(crits)}
            onAddOrUpdateDancer={async (d) => api.addOrUpdateDancer(d)}
            onDeleteDancer={async (dId) => api.deleteDancer(dId)}
            onOpenImporter={() => setIsImporterOpen(true)}
          />
        )}

        {activeTab === 'superadmin' && (
          <SuperAdminPanel
            users={dbState.users}
            scores={dbState.scores}
            dancers={dbState.dancers}
            categories={dbState.categories}
            fullDatabaseState={dbState}
            onUpdateUsers={async (usrs) => api.updateUsers(usrs)}
            onUpdateScore={async (sId, updates) => api.updateScore(sId, updates)}
            onDeleteScore={async (sId) => api.deleteScore(sId)}
            onResetDatabase={async (opts) => api.resetDatabase(opts)}
            onRestoreBackup={async (state) => api.restoreBackup(state)}
          />
        )}
      </main>

      {/* Universal Dancer Importer Modal (Excel / Word / Drive) */}
      <UniversalImporterModal
        categories={dbState.categories}
        isOpen={isImporterOpen}
        onClose={() => setIsImporterOpen(false)}
        onImportDancers={async (newDancers, newCategories) => {
          await api.batchImportDancers(newDancers, newCategories);
          setIsImporterOpen(false);
        }}
      />
    </div>
  );
}
