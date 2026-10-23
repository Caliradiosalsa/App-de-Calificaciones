import React, { useState } from 'react';
import { Category, Modality, Dancer, ScoreSubmission, User } from '../types/scoring';
import { Layers, ChevronRight, Search, CheckCircle2, Users, ArrowLeft } from 'lucide-react';
import type { Round } from '../types/domain';
import { findScoreIndex, getModalityRounds } from '../services/roundScope';

interface CategoryModalitySelectorProps {
  categories: Category[];
  dancers: Dancer[];
  scores: ScoreSubmission[];
  rounds?: Round[];
  currentUser: User;
  onSelectRound: (categoryId: string, modalityId: string) => void;
  selectedCategoryId?: string;
  selectedModalityId?: string;
}

export const CategoryModalitySelector: React.FC<CategoryModalitySelectorProps> = ({
  categories,
  dancers,
  scores,
  rounds,
  currentUser,
  onSelectRound,
  selectedCategoryId: initialCatId,
}) => {
  const [activeCategoryId, setActiveCategoryId] = useState<string | null>(initialCatId || null);
  const [searchQuery, setSearchQuery] = useState('');

  const filteredCategories = categories.filter((c) =>
    c.name.toLowerCase().includes(searchQuery.toLowerCase())
  );

  const selectedCategory = categories.find((c) => c.id === activeCategoryId);

  const hasScoreForCurrentRound = (dancer: Dancer) => {
    const modalityRounds = getModalityRounds(rounds, dancer.modalityId, dancer.categoryId);
    const activeRounds = modalityRounds.filter(
      (round) => round.status === 'open' || round.status === 'scoring'
    );
    const progressRound =
      activeRounds.length === 1
        ? activeRounds[0]
        : activeRounds.length === 0 && modalityRounds.length === 1
          ? modalityRounds[0]
          : undefined;
    if (modalityRounds.length > 0 && !progressRound) return false;
    return findScoreIndex(
      scores,
      {
        roundId: progressRound?.id,
        dancerId: dancer.id,
        judgeId: currentUser.id,
      },
      rounds,
      dancer.categoryId
    ) >= 0;
  };

  // Helper to compute progress for a modality
  const getModalityProgress = (categoryId: string, modalityId: string) => {
    const modDancers = dancers.filter(
      (d) => d.categoryId === categoryId && d.modalityId === modalityId
    );
    const scoredCount = modDancers.filter(hasScoreForCurrentRound).length;

    return {
      total: modDancers.length,
      scored: scoredCount,
      completed: modDancers.length > 0 && scoredCount === modDancers.length,
    };
  };

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6">
      {/* Category selection view */}
      {!selectedCategory ? (
        <div>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
            <div>
              <h2 className="text-xl sm:text-2xl font-bold text-white tracking-tight flex items-center gap-2">
                <Layers className="w-6 h-6 text-amber-400" />
                <span>Categorías de Competencia</span>
              </h2>
              <p className="text-xs text-slate-400 mt-1">
                Selecciona una categoría para ver sus modalidades y calificar a los bailarines
              </p>
            </div>

            {/* Search filter */}
            <div className="relative w-full sm:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-3.5 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar categoría..."
                aria-label="Buscar categoría"
                className="w-full min-h-11 pl-9 pr-4 py-2 bg-slate-900 border border-slate-800 rounded-xl text-xs text-white placeholder-slate-400 focus:outline-hidden focus:border-amber-400 focus-visible:ring-2 focus-visible:ring-amber-400"
              />
            </div>
          </div>

          {/* Overall Judge Progress Banner */}
          {currentUser.role === 'judge' && (
            <div className="p-4 sm:p-5 rounded-2xl bg-gradient-to-r from-slate-900 via-slate-900 to-amber-950/30 border border-slate-800 mb-6 shadow-sm">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 mb-2.5">
                <div className="flex items-center gap-2">
                  <div className="w-2.5 h-2.5 rounded-full bg-amber-400 animate-pulse" />
                  <span className="text-xs font-bold uppercase tracking-wider text-amber-400">
                    Avance de Evaluación · {currentUser.name}
                  </span>
                </div>
                <div className="text-xs font-mono">
                  <span className="text-white font-bold text-sm">
                    {dancers.filter(hasScoreForCurrentRound).length}
                  </span>
                  <span className="text-slate-400"> de {dancers.length} bailarines calificados </span>
                  <span className="text-amber-400 font-bold">
                    ({dancers.length > 0 ? Math.round((dancers.filter(hasScoreForCurrentRound).length / dancers.length) * 100) : 0}%)
                  </span>
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full bg-slate-950 rounded-full h-2.5 overflow-hidden p-0.5 border border-slate-800">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-500 to-amber-300 transition-all duration-500"
                  style={{
                    width: `${
                      dancers.length > 0
                        ? Math.round(
                            (dancers.filter((d) =>
                              hasScoreForCurrentRound(d)
                            ).length /
                              dancers.length) *
                              100
                          )
                        : 0
                    }%`,
                  }}
                />
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {filteredCategories.map((category) => {
              const catDancers = dancers.filter((d) => d.categoryId === category.id);
              const scoredCount = catDancers.filter((d) =>
                hasScoreForCurrentRound(d)
              ).length;
              const isAllScored = catDancers.length > 0 && scoredCount === catDancers.length;
              const catPercentage = catDancers.length > 0 ? Math.round((scoredCount / catDancers.length) * 100) : 0;

              return (
                <button
                  key={category.id}
                  onClick={() => setActiveCategoryId(category.id)}
                  className="group p-5 rounded-2xl bg-slate-900 border border-slate-800/80 hover:border-amber-400/60 hover:bg-slate-850 transition-all text-left flex flex-col justify-between shadow-sm relative overflow-hidden focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                >
                  <div>
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <span className="text-xs font-bold text-amber-400/90 font-mono">
                        CAT #{category.order}
                      </span>
                      {isAllScored ? (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-400 bg-emerald-950/50 px-2 py-0.5 rounded-full border border-emerald-800/50">
                          <CheckCircle2 className="w-3 h-3" />
                          Completada
                        </span>
                      ) : scoredCount > 0 ? (
                        <span className="text-[11px] font-bold text-amber-400 bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-800/40">
                          En progreso ({catPercentage}%)
                        </span>
                      ) : (
                        <span className="text-[11px] font-semibold text-slate-400 bg-slate-800/80 px-2 py-0.5 rounded-full">
                          Pendiente
                        </span>
                      )}
                    </div>

                    <h3 className="text-base font-bold text-white group-hover:text-amber-300 transition mb-3">
                      {category.name}
                    </h3>
                  </div>

                  <div>
                    {/* Visual Progress Bar for this category */}
                    <div className="mt-2 mb-2">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-400 font-medium">Calificados:</span>
                        <span className={`font-mono font-bold ${isAllScored ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {scoredCount} de {catDancers.length} ({catPercentage}%)
                        </span>
                      </div>
                      <div className="w-full bg-slate-950 rounded-full h-2 overflow-hidden border border-slate-800/80">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            isAllScored
                              ? 'bg-emerald-400'
                              : catPercentage > 0
                              ? 'bg-gradient-to-r from-amber-500 to-amber-300'
                              : 'bg-transparent'
                          }`}
                          style={{ width: `${catPercentage}%` }}
                        />
                      </div>
                    </div>

                    <div className="flex items-center justify-between text-xs text-slate-400 pt-2.5 border-t border-slate-800/60">
                      <span>{category.modalities.length} modalidades</span>
                      <span className="flex items-center gap-1 text-amber-400 font-semibold group-hover:translate-x-1 transition-transform">
                        Ver modalidades
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>

          {filteredCategories.length === 0 && (
            <div className="text-center py-12 bg-slate-900/50 border border-slate-800/60 rounded-2xl">
              <p className="text-sm text-slate-400">No se encontraron categorías con ese término.</p>
            </div>
          )}
        </div>
      ) : (
        /* Modality selection under the chosen category */
        <div>
          <button
            onClick={() => setActiveCategoryId(null)}
            className="-ml-2 flex items-center gap-2 min-h-11 px-2 text-xs font-semibold text-amber-400 hover:text-amber-300 mb-4 transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Volver a todas las categorías</span>
          </button>

          <div className="p-5 rounded-2xl bg-slate-900 border border-slate-800 mb-6">
            <span className="text-xs font-mono font-bold text-amber-400">
              CATEGORÍA #{selectedCategory.order}
            </span>
            <h2 className="text-2xl font-bold text-white mt-1">
              {selectedCategory.name}
            </h2>
            <p className="text-xs text-slate-400 mt-1">
              Selecciona una modalidad para comenzar a calificar las presentaciones
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            {selectedCategory.modalities.map((modality: Modality) => {
              const progress = getModalityProgress(selectedCategory.id, modality.id);
              const modDancers = dancers.filter(
                (d) => d.categoryId === selectedCategory.id && d.modalityId === modality.id
              );

              const modPercentage = progress.total > 0 ? Math.round((progress.scored / progress.total) * 100) : 0;

              return (
                <button
                  key={modality.id}
                  onClick={() => onSelectRound(selectedCategory.id, modality.id)}
                  className="p-5 rounded-2xl bg-slate-900 border border-slate-800 hover:border-amber-400/80 hover:bg-slate-850 transition text-left flex flex-col justify-between shadow-sm group focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                >
                  <div>
                    <div className="flex items-center justify-between mb-3">
                      <span className="text-xs font-mono font-semibold text-slate-400">
                        MOD #{modality.order}
                      </span>
                      {progress.completed ? (
                        <span className="flex items-center gap-1 text-[11px] font-semibold text-emerald-400 bg-emerald-950/40 px-2 py-0.5 rounded-full border border-emerald-800/40">
                          <CheckCircle2 className="w-3 h-3" />
                          Completada
                        </span>
                      ) : progress.scored > 0 ? (
                        <span className="text-[11px] text-amber-400 font-bold bg-amber-950/40 px-2 py-0.5 rounded-full border border-amber-800/40">
                          {progress.scored}/{progress.total} ({modPercentage}%)
                        </span>
                      ) : (
                        <span className="text-[11px] text-slate-400 font-semibold bg-slate-800/80 px-2 py-0.5 rounded-full">
                          0/{progress.total}
                        </span>
                      )}
                    </div>

                    <h4 className="text-base font-bold text-white group-hover:text-amber-300 transition mb-3">
                      {modality.name}
                    </h4>
                  </div>

                  <div>
                    {/* Visual Progress Bar for modality */}
                    <div className="mt-1 mb-2">
                      <div className="flex items-center justify-between text-[11px] mb-1">
                        <span className="text-slate-400">Calificados:</span>
                        <span className={`font-mono font-bold ${progress.completed ? 'text-emerald-400' : 'text-amber-400'}`}>
                          {progress.scored} de {progress.total} ({modPercentage}%)
                        </span>
                      </div>
                      <div className="w-full bg-slate-950 rounded-full h-1.5 overflow-hidden border border-slate-800">
                        <div
                          className={`h-full rounded-full transition-all duration-300 ${
                            progress.completed
                              ? 'bg-emerald-400'
                              : modPercentage > 0
                              ? 'bg-gradient-to-r from-amber-500 to-amber-300'
                              : 'bg-transparent'
                          }`}
                          style={{ width: `${modPercentage}%` }}
                        />
                      </div>
                    </div>

                    <div className="pt-2.5 border-t border-slate-800/60 flex items-center justify-between text-xs text-slate-400">
                      <span className="flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5" />
                        {modDancers.length} participantes
                      </span>
                      <span className="font-semibold text-amber-400 flex items-center gap-0.5 group-hover:translate-x-1 transition-transform">
                        Calificar
                        <ChevronRight className="w-4 h-4" />
                      </span>
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
