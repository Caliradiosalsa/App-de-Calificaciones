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
