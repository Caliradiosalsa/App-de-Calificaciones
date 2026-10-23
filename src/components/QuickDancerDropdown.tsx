import React, { useState, useMemo, useRef, useEffect } from 'react';
import { Dancer, ScoreSubmission, isDancerOfficiallyAbsent } from '../types/scoring';
import { formatScore } from '../utils/numberParser';
import type { Round } from '../types/domain';
import { findScoreIndex } from '../services/roundScope';
import {
  ChevronDown,
  Search,
  CheckCircle,
  Clock,
  UserX,
  X,
  Sparkles,
  ArrowRight,
  Filter,
} from 'lucide-react';

interface QuickDancerDropdownProps {
  dancers: Dancer[];
  selectedIndex: number;
  onSelectDancer: (index: number) => void;
  existingScores: ScoreSubmission[];
  rounds?: Round[];
  roundId?: string;
  currentUserId: string;
  onMarkAbsent?: (dancerId: string) => Promise<void>;
  showDorsal?: boolean;
}

export const QuickDancerDropdown: React.FC<QuickDancerDropdownProps> = ({
  dancers,
  selectedIndex,
  onSelectDancer,
  existingScores,
  rounds,
  roundId,
  currentUserId,
  onMarkAbsent,
  showDorsal = false,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [activeFilter, setActiveFilter] = useState<'all' | 'pending' | 'scored' | 'absent'>('all');
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const currentDancer = dancers[selectedIndex] || null;

  // Close dropdown on outside click
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      // Focus search input on open
      setTimeout(() => searchInputRef.current?.focus(), 50);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isOpen]);

  // Map each dancer's current scoring status
  const dancerStatusList = useMemo(() => {
    return dancers.map((d, index) => {
      const scoreIndex = findScoreIndex(
        existingScores,
        { roundId, dancerId: d.id, judgeId: currentUserId },
        rounds,
        d.categoryId
      );
      const score = scoreIndex >= 0 ? existingScores[scoreIndex] : undefined;
      const isAbsent = isDancerOfficiallyAbsent(d) || Boolean(score?.didNotShow);
      const isScored = !isAbsent && score !== undefined;
      const isPending = !isScored && !isAbsent;

      return {
        dancer: d,
        index,
        turnNumber: index + 1,
        score,
        isAbsent,
        isScored,
        isPending,
      };
    });
  }, [dancers, existingScores, currentUserId, roundId, rounds]);

  // Status counts
  const pendingCount = useMemo(
    () => dancerStatusList.filter((d) => d.isPending).length,
    [dancerStatusList]
  );
  const scoredCount = useMemo(
    () => dancerStatusList.filter((d) => d.isScored).length,
    [dancerStatusList]
  );
  const absentCount = useMemo(
    () => dancerStatusList.filter((d) => d.isAbsent).length,
    [dancerStatusList]
  );

  // Next pending dancer in order
  const nextPendingDancer = useMemo(() => {
    // Look first after current index, then wrap around
    const after = dancerStatusList.find((d) => d.index > selectedIndex && d.isPending);
    if (after) return after;
    return dancerStatusList.find((d) => d.isPending);
  }, [dancerStatusList, selectedIndex]);

  // Filtered list based on search and tab filter
  const filteredList = useMemo(() => {
    return dancerStatusList
      .filter((item) => {
        if (activeFilter === 'pending') return item.isPending;
        if (activeFilter === 'scored') return item.isScored;
        if (activeFilter === 'absent') return item.isAbsent;
        return true;
      })
      .filter((item) => {
        if (!searchQuery.trim()) return true;
        const q = searchQuery.toLowerCase();
        return (
          item.dancer.name.toLowerCase().includes(q) ||
          (item.dancer.studioOrCountry && item.dancer.studioOrCountry.toLowerCase().includes(q)) ||
          (showDorsal && item.dancer.bibNumber && item.dancer.bibNumber.includes(q))
        );
      });
  }, [dancerStatusList, activeFilter, searchQuery, showDorsal]);

  const handleSelect = (idx: number) => {
    onSelectDancer(idx);
    setIsOpen(false);
  };

  const handleMarkAbsentClick = async (e: React.MouseEvent, dancerId: string) => {
    e.stopPropagation();
    if (onMarkAbsent) {
      await onMarkAbsent(dancerId);
    }
  };

  if (!currentDancer) return null;

  return (
    <div className={`relative w-full mb-3 ${isOpen ? 'z-[9999]' : 'z-20'}`} ref={dropdownRef}>
      {/* Dropdown Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`w-full flex items-center justify-between p-3.5 bg-slate-900 hover:bg-slate-850 border rounded-2xl transition shadow-lg text-left ${
          isOpen
            ? 'border-amber-400 ring-2 ring-amber-400/20'
            : 'border-slate-800 hover:border-slate-700'
        }`}
        aria-expanded={isOpen}
      >
        <div className="flex items-center gap-3 truncate min-w-0">
          {/* Turn Number Badge */}
          <span className="w-9 h-9 rounded-xl bg-amber-400 text-slate-950 font-black text-xs flex items-center justify-center shrink-0 shadow-md">
            T-{selectedIndex + 1}
          </span>

          <div className="truncate min-w-0">
            <div className="flex items-center gap-2">
              <span className="text-xs uppercase font-bold text-slate-400 tracking-wider">
                Artista en Evaluación
              </span>
              {showDorsal && currentDancer.bibNumber && (
                <span className="px-1.5 py-0.2 rounded bg-slate-800 text-slate-300 font-mono text-xs">
                  #{currentDancer.bibNumber}
                </span>
              )}
            </div>

            <div className="text-sm sm:text-base font-black text-white truncate">
              {currentDancer.name}
            </div>

            <div className="text-xs text-amber-400 font-medium truncate">
              {currentDancer.studioOrCountry || 'Artista Independiente'}
            </div>
          </div>
        </div>

        {/* Right Badges & Chevron */}
        <div className="flex items-center gap-2 shrink-0 ml-2">
          {/* Prominent Pending Counter Badge */}
          <span
            className={`hidden sm:inline-flex items-center gap-1 px-2.5 py-1 rounded-xl text-xs font-bold font-mono border ${
              pendingCount > 0
                ? 'bg-amber-950/70 text-amber-300 border-amber-600/50'
                : 'bg-emerald-950/70 text-emerald-300 border-emerald-600/50'
            }`}
            title={`${pendingCount} artistas pendientes por calificar en esta ronda`}
          >
            <Clock className="w-3.5 h-3.5" />
            <span>{pendingCount} pendientes</span>
          </span>

          <span className="text-xs font-semibold text-slate-400 hidden md:inline">
            Seleccionar
          </span>

          <div className="p-1 rounded-lg bg-slate-800 text-slate-400 transition-transform duration-200">
            <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180 text-amber-400' : ''}`} />
          </div>
        </div>
      </button>

      {/* Floating Dropdown Menu (Overlaid above all cards and modals) */}
      {isOpen && (
        <>
          {/* Backdrop to close on outside click and ensure foreground focus */}
          <div
            className="fixed inset-0 z-[9998] bg-black/60 backdrop-blur-xs"
            onClick={() => setIsOpen(false)}
          />

          <div className="absolute left-0 right-0 top-full mt-2 z-[9999] bg-slate-900 border border-slate-700 rounded-3xl p-4 shadow-2xl backdrop-blur-md animate-in fade-in slide-in-from-top-2 duration-150 max-h-[75vh] flex flex-col ring-1 ring-amber-400/40">
            {/* Header & Quick Next Action */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-xs font-bold text-white uppercase tracking-wider">
                  Listado Rápido de Artistas
                </span>
                <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[11px] font-mono">
                  {dancers.length} total
                </span>
              </div>

            {/* Quick Next Pending shortcut button */}
            {nextPendingDancer && (
              <button
                type="button"
                onClick={() => handleSelect(nextPendingDancer.index)}
                className="px-3 py-1.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 text-xs font-black flex items-center justify-center gap-1.5 shadow-sm transition active:scale-95"
              >
                <span>Siguiente Pendiente:</span>
                <span className="underline max-w-[140px] truncate">{nextPendingDancer.dancer.name}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Search Box */}
          <div className="relative my-3">
            <Search className="w-4 h-4 absolute left-3 top-2.5 text-slate-400" />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Buscar por artista o academia (sin dorsales)..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-9 pr-8 py-2 bg-slate-950 border border-slate-800 focus:border-amber-400 focus:ring-1 focus:ring-amber-400 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden transition"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-slate-400 hover:text-white"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter Pills with Counters */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-2 mb-2 scrollbar-none text-xs">
            <button
              type="button"
              onClick={() => setActiveFilter('all')}
              className={`px-3 py-1 rounded-xl font-bold whitespace-nowrap transition ${
                activeFilter === 'all'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-slate-950 text-slate-400 hover:text-white border border-slate-800'
              }`}
            >
              Todos ({dancers.length})
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter('pending')}
              className={`px-3 py-1 rounded-xl font-bold whitespace-nowrap flex items-center gap-1 transition ${
                activeFilter === 'pending'
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-amber-950/40 text-amber-300 hover:text-amber-200 border border-amber-800/50'
              }`}
            >
              <Clock className="w-3 h-3" />
              <span>Pendientes ({pendingCount})</span>
            </button>

            <button
              type="button"
              onClick={() => setActiveFilter('scored')}
              className={`px-3 py-1 rounded-xl font-bold whitespace-nowrap flex items-center gap-1 transition ${
                activeFilter === 'scored'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'bg-emerald-950/40 text-emerald-300 hover:text-emerald-200 border border-emerald-800/50'
              }`}
            >
              <CheckCircle className="w-3 h-3" />
              <span>Calificados ({scoredCount})</span>
            </button>

            {absentCount > 0 && (
              <button
                type="button"
                onClick={() => setActiveFilter('absent')}
                className={`px-3 py-1 rounded-xl font-bold whitespace-nowrap flex items-center gap-1 transition ${
                  activeFilter === 'absent'
                    ? 'bg-rose-500 text-white'
                    : 'bg-rose-950/40 text-rose-300 hover:text-rose-200 border border-rose-800/50'
                }`}
              >
                <UserX className="w-3 h-3" />
                <span>No se presentó ({absentCount})</span>
              </button>
            )}
          </div>

          {/* List of Dancers */}
          <div className="flex-1 overflow-y-auto space-y-1.5 pr-1 max-h-[380px]">
            {filteredList.length === 0 ? (
              <div className="py-8 text-center text-slate-400 text-xs bg-slate-950/50 rounded-2xl">
                No se encontraron artistas con ese criterio de búsqueda.
              </div>
            ) : (
              filteredList.map((item) => {
                const isSelected = item.index === selectedIndex;

                return (
                  <div
                    key={item.dancer.id}
                    onClick={() => handleSelect(item.index)}
                    className={`w-full p-2.5 rounded-2xl border transition flex items-center justify-between gap-3 cursor-pointer text-left ${
                      isSelected
                        ? 'bg-amber-400/15 border-amber-400 ring-1 ring-amber-400/50'
                        : item.isAbsent
                        ? 'bg-rose-950/20 border-rose-900/40 hover:border-rose-700 opacity-80'
                        : item.isScored
                        ? 'bg-emerald-950/20 border-emerald-800/40 hover:border-emerald-700'
                        : 'bg-slate-950 border-slate-800 hover:border-slate-700'
                    }`}
                  >
                    <div className="flex items-center gap-2.5 truncate min-w-0">
                      <span className="w-7 h-7 rounded-xl bg-slate-800 text-slate-300 font-mono font-bold text-xs flex items-center justify-center shrink-0">
                        #{item.turnNumber}
                      </span>

                      <div className="truncate min-w-0">
                        <div className="font-bold text-white text-xs truncate">
                          {item.dancer.name}
                        </div>
                        <div className="text-[11px] text-amber-400 font-medium truncate">
                          {item.dancer.studioOrCountry || 'Artista Independiente'}
                        </div>
                      </div>
                    </div>

                    {/* Status & Quick Absent Trigger */}
                    <div className="flex items-center gap-2 shrink-0">
                      {item.isAbsent ? (
                        <span className="px-2 py-0.5 rounded-full bg-rose-950 text-rose-300 border border-rose-800 text-xs font-bold flex items-center gap-1">
                          <UserX className="w-3 h-3" />
                          <span>No se presentó (0 pts)</span>
                        </span>
                      ) : item.isScored ? (
                        <span className="px-2 py-0.5 rounded-full bg-emerald-950 text-emerald-300 border border-emerald-800 text-xs font-mono font-bold flex items-center gap-1">
                          <CheckCircle className="w-3 h-3" />
                          <span>{formatScore(item.score!.finalScore)} pts</span>
                        </span>
                      ) : (
                        <div className="flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-full bg-slate-800 text-slate-400 text-xs font-medium flex items-center gap-1">
                            <Clock className="w-3 h-3" />
                            <span>Pendiente</span>
                          </span>

                          {onMarkAbsent && (
                            <button
                              type="button"
                              onClick={(e) => handleMarkAbsentClick(e, item.dancer.id)}
                              className="px-2 py-0.5 rounded-lg bg-rose-950/70 hover:bg-rose-900 text-rose-300 border border-rose-800/80 text-xs font-bold transition active:scale-95 flex items-center gap-1"
                              title="Marcar como inasistencia y asignar 0.00 pts"
                            >
                              <UserX className="w-3 h-3" />
                              <span className="hidden sm:inline">No asistió</span>
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {/* Footer with summary and close */}
          <div className="pt-2.5 mt-2 border-t border-slate-800 flex items-center justify-between text-xs text-slate-400">
            <span>
              {pendingCount === 0 ? '✓ Todos los artistas calificados' : `${pendingCount} artistas pendientes por evaluar`}
            </span>
            <button
              type="button"
              onClick={() => setIsOpen(false)}
              className="px-3 py-1 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-bold transition"
            >
              Cerrar lista
            </button>
          </div>
        </div>
      </>
    )}
  </div>
  );
};
