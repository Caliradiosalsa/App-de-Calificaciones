import React, { useState, useEffect } from 'react';
import {
  Category,
  Modality,
  Criterion,
  Dancer,
  ScoreSubmission,
  User,
  CompetitionSettings,
  getEffectiveMinScore,
  getEffectiveMaxScore,
  getEffectiveMaxPenalty,
  isDancerOfficiallyAbsent,
  MAX_SUPPORTED_SCORE,
} from '../types/scoring';
import {
  parseFlexibleDecimal,
  parsePenaltyDecimal,
  validateMaxPenaltyConfig,
} from '../utils/numberParser';
import {
  Layers,
  Sliders,
  Users,
  Plus,
  Trash2,
  Edit2,
  Check,
  X,
  FileSpreadsheet,
  ShieldAlert,
  Download,
  Flag,
} from 'lucide-react';
import { PenaltyAuditLog } from './PenaltyAuditLog';
import { RoundAdminPanel } from './RoundAdminPanel';
import type { Round } from '../types/domain';

interface AdminPanelProps {
  categories: Category[];
  criteria: Criterion[];
  dancers: Dancer[];
  scores?: ScoreSubmission[];
  users?: User[];
  competition?: CompetitionSettings;
  /** Rondas canónicas (Step 3F): administración del ciclo de vida. */
  rounds?: Round[];
  /** Usuario en sesión: decide qué acciones administrativas se habilitan. */
  currentUser?: User;
  onUpdateCategories: (categories: Category[]) => Promise<void>;
  onUpdateCriteria: (criteria: Criterion[]) => Promise<void>;
  onAddOrUpdateDancer: (dancer: Dancer) => Promise<void>;
  onDeleteDancer: (dancerId: string) => Promise<void>;
  onOpenImporter: () => void;
  onOpenExportCenter?: () => void;
  onUpdateCompetition?: (settings: CompetitionSettings) => Promise<CompetitionSettings | void>;
  onSetOfficialAbsence?: (dancerId: string, confirmed: boolean, reason: string) => Promise<void>;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  categories,
  criteria,
  dancers,
  scores = [],
  users = [],
  competition,
  rounds = [],
  currentUser,
  onUpdateCategories,
  onUpdateCriteria,
  onAddOrUpdateDancer,
  onDeleteDancer,
  onOpenImporter,
  onOpenExportCenter,
  onUpdateCompetition,
  onSetOfficialAbsence,
}) => {
  const [activeTab, setActiveTab] = useState<'categories' | 'criteria' | 'dancers' | 'rounds' | 'penalties' | 'competition'>('categories');

  // Category & Modality editing state
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [newCatMaxPenalty, setNewCatMaxPenalty] = useState('');
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [newModName, setNewModName] = useState('');
  const [newModMaxPenalty, setNewModMaxPenalty] = useState('');
  const [editingModJudges, setEditingModJudges] = useState<string[]>([]);

  // Selected Category for adding modality
  const [targetCatIdForMod, setTargetCatIdForMod] = useState<string>(categories[0]?.id || '');

  // Add category state
  const [addCatInput, setAddCatInput] = useState('');

  // Dancer form state
  const [isAddingDancer, setIsAddingDancer] = useState(false);
  const [dancerBib, setDancerBib] = useState('');
  const [dancerName, setDancerName] = useState('');
  const [dancerCatId, setDancerCatId] = useState(categories[0]?.id || '');
  const [dancerModId, setDancerModId] = useState(categories[0]?.modalities[0]?.id || '');
  const [dancerStudio, setDancerStudio] = useState('');

  // Criteria editing state
  const [editingCritId, setEditingCritId] = useState<string | null>(null);
  const [editingCritName, setEditingCritName] = useState('');

  // Competition settings state & effective scores
  const effectiveMinScore = getEffectiveMinScore(competition);
  const effectiveMaxScore = getEffectiveMaxScore(competition);
  const effectiveMaxPenalty = getEffectiveMaxPenalty(competition);

  const [minScoreInput, setMinScoreInput] = useState<string>(() =>
    (competition?.minScore ?? 5.0).toFixed(2)
  );
  const [maxScoreInput, setMaxScoreInput] = useState<string>(() =>
    (competition?.maxScore ?? 10.0).toFixed(2)
  );
  const [maxPenaltyInput, setMaxPenaltyInput] = useState<string>(() =>
    competition?.maxPenalty !== undefined ? competition.maxPenalty.toFixed(2) : ''
  );
  const [competitionNameInput, setCompetitionNameInput] = useState<string>(() =>
    competition?.name || ''
  );
  const [isSavingCompetition, setIsSavingCompetition] = useState(false);
  const [competitionSaveSuccess, setCompetitionSaveSuccess] = useState(false);
  const [competitionSaveError, setCompetitionSaveError] = useState<string | null>(null);

  useEffect(() => {
    if (competition?.minScore !== undefined) {
      setMinScoreInput(competition.minScore.toFixed(2));
    }
    if (competition?.maxScore !== undefined) {
      setMaxScoreInput(competition.maxScore.toFixed(2));
    }
    if (competition?.maxPenalty !== undefined) {
      setMaxPenaltyInput(competition.maxPenalty.toFixed(2));
    } else {
      setMaxPenaltyInput('');
    }
    if (competition?.name !== undefined) {
      setCompetitionNameInput(competition.name);
    }
  }, [competition]);

  const handleSaveCompetitionSettings = async () => {
    if (!onUpdateCompetition) return;
    const minVal = parseFlexibleDecimal(minScoreInput);
    const maxVal = parseFlexibleDecimal(maxScoreInput);

    if (minVal === null || minVal < 0 || minVal > MAX_SUPPORTED_SCORE) {
      setCompetitionSaveError(`La calificación mínima debe ser un número finito entre 0 y ${MAX_SUPPORTED_SCORE}.`);
      return;
    }
    if (maxVal === null || maxVal <= 0 || maxVal > MAX_SUPPORTED_SCORE) {
      setCompetitionSaveError(`La calificación máxima debe ser un número finito mayor que 0 y hasta ${MAX_SUPPORTED_SCORE}.`);
      return;
    }
    if (minVal >= maxVal) {
      setCompetitionSaveError('La calificación mínima debe ser inferior a la calificación máxima.');
      return;
    }

    let maxPenaltyVal: number | undefined = undefined;
    if (maxPenaltyInput.trim() !== '') {
      const parsedPen = parsePenaltyDecimal(maxPenaltyInput);
      if (parsedPen.error || parsedPen.value === null) {
        setCompetitionSaveError(parsedPen.error || 'La penalización máxima debe ser un número válido.');
        return;
      }
      const validation = validateMaxPenaltyConfig(parsedPen.value);
      if (!validation.valid) {
        setCompetitionSaveError(validation.error!);
        return;
      }
      maxPenaltyVal = parsedPen.value;
    }

    setIsSavingCompetition(true);
    setCompetitionSaveError(null);
    try {
      await onUpdateCompetition({
        ...(competition || {}),
        name: competitionNameInput.trim() || undefined,
        minScore: minVal,
        maxScore: maxVal,
        maxPenalty: maxPenaltyVal,
      });
      setCompetitionSaveSuccess(true);
      setTimeout(() => setCompetitionSaveSuccess(false), 3000);
    } catch (err: any) {
      setCompetitionSaveError(err.message || 'Error al guardar la configuración de competencia');
    } finally {
      setIsSavingCompetition(false);
    }
  };

  // Category Actions
  const handleAddCategory = async () => {
    if (!addCatInput.trim()) return;
    const newCategory: Category = {
      id: `cat-${Date.now()}`,
      name: addCatInput.trim(),
      order: categories.length + 1,
      modalities: [
        {
          id: `mod-${Date.now()}-1`,
          categoryId: `cat-${Date.now()}`,
          name: 'Solista',
          order: 1,
        },
      ],
    };
    await onUpdateCategories([...categories, newCategory]);
    setAddCatInput('');
  };

  const handleDeleteCategory = async (catId: string) => {
    if (!confirm('¿Estás seguro de eliminar esta categoría y sus modalidades asociadas?')) return;
    await onUpdateCategories(categories.filter((c) => c.id !== catId));
  };

  const handleSaveCategoryName = async (catId: string) => {
    if (!newCatName.trim()) return;
    let penOverride: number | undefined = undefined;
    if (newCatMaxPenalty.trim() !== '') {
      const parsed = parsePenaltyDecimal(newCatMaxPenalty);
      if (parsed.error || parsed.value === null) {
        alert(parsed.error || 'La penalización máxima debe ser un número válido.');
        return;
      }
      const validation = validateMaxPenaltyConfig(parsed.value);
      if (!validation.valid) {
        alert(validation.error!);
        return;
      }
      penOverride = parsed.value;
    }
    const updated = categories.map((c) =>
      c.id === catId
        ? {
            ...c,
            name: newCatName.trim(),
            maxPenalty: penOverride,
          }
        : c
    );
    await onUpdateCategories(updated);
    setEditingCatId(null);
    setNewCatName('');
    setNewCatMaxPenalty('');
  };

  // Modality Actions
  const handleAddModality = async () => {
    if (!newModName.trim() || !targetCatIdForMod) return;
    const cat = categories.find((c) => c.id === targetCatIdForMod);
    if (!cat) return;

    const newMod: Modality = {
      id: `mod-${Date.now()}`,
      categoryId: cat.id,
      name: newModName.trim(),
      order: cat.modalities.length + 1,
    };

    const updated = categories.map((c) =>
      c.id === cat.id ? { ...c, modalities: [...c.modalities, newMod] } : c
    );
    await onUpdateCategories(updated);
    setNewModName('');
  };

  const handleDeleteModality = async (catId: string, modId: string) => {
    if (!confirm('¿Deseas eliminar esta modalidad?')) return;
    const updated = categories.map((c) => {
      if (c.id === catId) {
        return { ...c, modalities: c.modalities.filter((m) => m.id !== modId) };
      }
      return c;
    });
    await onUpdateCategories(updated);
  };

  const handleSaveModalityName = async (catId: string, modId: string) => {
    if (!newModName.trim()) return;
    let penOverride: number | undefined = undefined;
    if (newModMaxPenalty.trim() !== '') {
      const parsed = parsePenaltyDecimal(newModMaxPenalty);
      if (parsed.error || parsed.value === null) {
        alert(parsed.error || 'La penalización máxima debe ser un número válido.');
        return;
      }
      const validation = validateMaxPenaltyConfig(parsed.value);
      if (!validation.valid) {
        alert(validation.error!);
        return;
      }
      penOverride = parsed.value;
    }
    const updated = categories.map((c) => {
      if (c.id === catId) {
        return {
          ...c,
          modalities: c.modalities.map((m) =>
            m.id === modId
              ? {
                  ...m,
                  name: newModName.trim(),
                  maxPenalty: penOverride,
                  assignedJudgeIds: editingModJudges.length > 0 ? editingModJudges : undefined,
                }
              : m
          ),
        };
      }
      return c;
    });
    await onUpdateCategories(updated);
    setEditingModId(null);
    setNewModName('');
    setNewModMaxPenalty('');
    setEditingModJudges([]);
  };

  // Criteria Actions
  const handleSaveCriterionName = async (critId: string) => {
    if (!editingCritName.trim()) return;
    const updated = criteria.map((c) =>
      c.id === critId ? { ...c, name: editingCritName.trim() } : c
    );
    await onUpdateCriteria(updated);
    setEditingCritId(null);
    setEditingCritName('');
  };

  // Dancer Actions
  const handleSaveNewDancer = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dancerName.trim()) return;

    const newDancer: Dancer = {
      id: `dan-${Date.now()}`,
      bibNumber: dancerBib.trim() || undefined,
      name: dancerName.trim(),
      categoryId: dancerCatId,
      modalityId: dancerModId,
      studioOrCountry: dancerStudio.trim() || undefined,
    };

    await onAddOrUpdateDancer(newDancer);
    setDancerBib('');
    setDancerName('');
    setDancerStudio('');
    setIsAddingDancer(false);
  };

  const handleToggleOfficialAbsence = async (dancer: Dancer) => {
    if (!onSetOfficialAbsence) return;
    const isCurrentlyAbsent = isDancerOfficiallyAbsent(dancer);
    if (isCurrentlyAbsent) {
      const reason = window.prompt(
        `Ingrese el motivo justificado para REVOCAR la ausencia oficial de #${dancer.bibNumber} ${dancer.name} (obligatorio para auditoría):`
      );
      if (reason && reason.trim()) {
        await onSetOfficialAbsence(dancer.id, false, reason.trim());
      }
    } else {
      const reason = window.prompt(
        `Ingrese el motivo justificado de la AUSENCIA OFICIAL para #${dancer.bibNumber} ${dancer.name} (obligatorio para auditoría):`
      );
      if (reason && reason.trim()) {
        await onSetOfficialAbsence(dancer.id, true, reason.trim());
      }
    }
  };

  return (
    <div className="max-w-6xl w-full mx-auto px-4 sm:px-6 py-6 pb-24 overflow-x-hidden">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-white tracking-tight">
            Panel de Administración del Torneo
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Gestión de categorías (hasta 30+), modalidades (hasta 6+), 10 criterios de calificación y bailarines
          </p>
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          {onOpenExportCenter && (
            <button
              type="button"
              onClick={onOpenExportCenter}
              className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 border border-slate-700 font-bold text-xs flex items-center gap-2 shadow-sm transition min-h-[44px] active:scale-95 shrink-0 focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
              title="Abrir Centro Oficial de Exportación de Resultados"
            >
              <Download className="w-4 h-4" />
              <span>Centro de Exportación</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenImporter}
            className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-md transition min-h-[44px] active:scale-95 shrink-0 focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
          >
            <FileSpreadsheet className="w-4 h-4" />
            <span>Importar Excel / Word / Drive</span>
          </button>
        </div>
      </div>

      {/* Admin Tab Switcher */}
      <div className="flex items-center gap-2 border-b border-slate-800 pb-3 mb-6 overflow-x-auto">
        <button
          onClick={() => setActiveTab('categories')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'categories'
              ? 'bg-amber-400 text-slate-950 shadow-sm'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Layers className="w-4 h-4" />
          <span>Categorías y Modalidades ({categories.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('criteria')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'criteria'
              ? 'bg-amber-400 text-slate-950 shadow-sm'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>10 Criterios de Evaluación</span>
        </button>

        <button
          onClick={() => setActiveTab('dancers')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'dancers'
              ? 'bg-amber-400 text-slate-950 shadow-sm'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Users className="w-4 h-4" />
          <span>Participantes ({dancers.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('rounds')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'rounds'
              ? 'bg-amber-400 text-slate-950 shadow-sm'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Flag className="w-4 h-4" />
          <span>Rondas ({rounds.length})</span>
        </button>

        <button
          onClick={() => setActiveTab('penalties')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'penalties'
              ? 'bg-amber-400 text-slate-950 shadow-sm'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <ShieldAlert className="w-4 h-4 text-amber-400" />
          <span>Log de Penalizaciones ({scores.filter((s) => s.penalty > 0).length})</span>
        </button>

        <button
          onClick={() => setActiveTab('competition')}
          className={`px-4 py-2 rounded-xl text-xs font-bold transition flex items-center gap-1.5 whitespace-nowrap ${
            activeTab === 'competition'
              ? 'bg-amber-400 text-slate-950 shadow-sm'
              : 'bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Sliders className="w-4 h-4" />
          <span>Configuración de Competencia</span>
        </button>
      </div>

      {/* Tab: Categories and Modalities */}
      {activeTab === 'categories' && (
        <div className="space-y-6">
          {/* Add Category Form */}
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row items-center gap-3">
            <input
              type="text"
              value={addCatInput}
              onChange={(e) => setAddCatInput(e.target.value)}
              placeholder="Nueva categoría (ej. Hip Hop Infantil, Salsa Profesional)..."
              className="w-full sm:flex-1 px-4 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
            />
            <button
              onClick={handleAddCategory}
              disabled={!addCatInput.trim()}
              className="w-full sm:w-auto px-5 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-40 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Agregar Categoría</span>
            </button>
          </div>

          {/* Add Modality to existing Category */}
          <div className="p-4 rounded-2xl bg-slate-900 border border-slate-800 flex flex-col sm:flex-row items-center gap-3">
            <select
              value={targetCatIdForMod}
              onChange={(e) => setTargetCatIdForMod(e.target.value)}
              className="w-full sm:w-60 px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:outline-hidden focus:border-amber-400"
            >
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
            <input
              type="text"
              value={newModName}
              onChange={(e) => setNewModName(e.target.value)}
              placeholder="Nombre de la nueva modalidad (ej. Megacrew, Trío, Solista Open)..."
              className="w-full sm:flex-1 px-4 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white placeholder-slate-500 focus:outline-hidden focus:border-amber-400"
            />
            <button
              onClick={handleAddModality}
              disabled={!newModName.trim()}
              className="w-full sm:w-auto px-5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-40 text-amber-400 border border-amber-500/30 font-bold text-xs flex items-center justify-center gap-1.5 transition active:scale-95 shrink-0"
            >
              <Plus className="w-4 h-4" />
              <span>Agregar Modalidad</span>
            </button>
          </div>

          {/* Categories List */}
          <div className="space-y-4">
            {categories.map((cat) => (
              <div
                key={cat.id}
                className="p-5 rounded-2xl bg-slate-900 border border-slate-800"
              >
                {/* Category Header */}
                <div className="flex items-center justify-between pb-3 border-b border-slate-800 mb-3">
                  {editingCatId === cat.id ? (
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 flex-1 mr-4">
                      <input
                        type="text"
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        placeholder="Nombre de categoría"
                        className="px-3 py-1.5 bg-slate-950 border border-amber-400 rounded-lg text-xs text-white flex-1"
                      />
                      <div className="flex items-center gap-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={newCatMaxPenalty}
                          onChange={(e) => setNewCatMaxPenalty(e.target.value)}
                          placeholder={`Máx pen: ${effectiveMaxPenalty.toFixed(2)}`}
                          title="Límite de penalización para la categoría (dejar vacío para heredar de competencia)"
                          className="w-28 px-2 py-1.5 bg-slate-950 border border-slate-700 focus:border-amber-400 rounded-lg text-xs text-amber-300 font-mono"
                        />
                        <button
                          onClick={() => handleSaveCategoryName(cat.id)}
                          className="p-1.5 rounded-lg bg-emerald-500 text-slate-950"
                          title="Guardar categoría"
                        >
                          <Check className="w-4 h-4" />
                        </button>
                        <button
                          onClick={() => setEditingCatId(null)}
                          className="p-1.5 rounded-lg bg-slate-800 text-slate-300"
                          title="Cancelar"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-mono font-bold text-amber-400">
                        CAT #{cat.order}
                      </span>
                      <h3 className="text-base font-bold text-white">{cat.name}</h3>
                      <span
                        className="text-[11px] font-mono px-2 py-0.5 rounded-md bg-slate-950 border border-slate-800 text-slate-400"
                        title={
                          cat.maxPenalty !== undefined
                            ? `Override de categoría: ${cat.maxPenalty.toFixed(2)} pts`
                            : `Heredado de competencia: ${effectiveMaxPenalty.toFixed(2)} pts`
                        }
                      >
                        Pen: {cat.maxPenalty !== undefined ? `${cat.maxPenalty.toFixed(2)} pts` : `(heredado ${effectiveMaxPenalty.toFixed(2)})`}
                      </span>
                      <button
                        onClick={() => {
                          setEditingCatId(cat.id);
                          setNewCatName(cat.name);
                          setNewCatMaxPenalty(cat.maxPenalty !== undefined ? cat.maxPenalty.toFixed(2) : '');
                        }}
                        className="p-1 text-slate-400 hover:text-amber-400"
                        title="Editar categoría y límite"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <button
                    onClick={() => handleDeleteCategory(cat.id)}
                    className="p-1 text-slate-400 hover:text-rose-400 transition"
                    title="Eliminar categoría"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>

                {/* Modalities inside this category */}
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2">
                  {cat.modalities.map((mod) => (
                    <div
                      key={mod.id}
                      className="p-2.5 rounded-xl bg-slate-950 border border-slate-800/80 flex items-center justify-between text-xs"
                    >
                      {editingModId === mod.id ? (
                        <div className="flex flex-col gap-2 w-full">
                          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1 w-full">
                            <input
                              type="text"
                              value={newModName}
                              onChange={(e) => setNewModName(e.target.value)}
                              placeholder="Nombre modalidad"
                              className="px-2 py-1 bg-slate-900 border border-amber-400 rounded-md text-xs text-white flex-1"
                            />
                            <div className="flex items-center gap-1">
                              <input
                                type="text"
                                inputMode="decimal"
                                value={newModMaxPenalty}
                                onChange={(e) => setNewModMaxPenalty(e.target.value)}
                                placeholder={`Pen: ${getEffectiveMaxPenalty(competition, cat).toFixed(2)}`}
                                title="Override de penalización para esta modalidad (vacío para heredar)"
                                className="w-20 px-1.5 py-1 bg-slate-900 border border-slate-700 rounded-md text-xs text-amber-300 font-mono"
                              />
                              <button
                                onClick={() => handleSaveModalityName(cat.id, mod.id)}
                                className="p-1 text-emerald-400 hover:text-emerald-300"
                                title="Guardar"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                onClick={() => {
                                  setEditingModId(null);
                                  setEditingModJudges([]);
                                }}
                                className="p-1 text-slate-400 hover:text-slate-300"
                                title="Cancelar"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>
                          <div className="pt-2 border-t border-slate-800 w-full">
                            <div className="flex items-center justify-between mb-1">
                              <span className="text-[11px] font-semibold text-slate-300">Panel de Jueces:</span>
                              <span className="text-xs text-amber-400 font-mono">
                                {editingModJudges.length > 0
                                  ? `${editingModJudges.length} seleccionado(s)`
                                  : 'Sin panel (no se puede calificar)'}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1 p-1 bg-slate-900 rounded-lg border border-slate-800 max-h-28 overflow-y-auto">
                              {users.filter((u) => u.role === 'judge').length === 0 ? (
                                <span className="text-xs text-slate-400 italic p-1">
                                  No hay jueces registrados
                                </span>
                              ) : (
                                users
                                  .filter((u) => u.role === 'judge')
                                  .map((j) => {
                                    const isSelected = editingModJudges.includes(j.id);
                                    return (
                                      <button
                                        key={j.id}
                                        type="button"
                                        onClick={() => {
                                          setEditingModJudges((prev) =>
                                            isSelected
                                              ? prev.filter((id) => id !== j.id)
                                              : [...prev, j.id]
                                          );
                                        }}
                                        className={`min-h-[32px] px-2 py-0.5 rounded text-[11px] font-medium border flex items-center gap-1 transition ${
                                          isSelected
                                            ? 'bg-amber-400/20 text-amber-300 border-amber-400/50'
                                            : 'bg-slate-950 text-slate-400 border-slate-700 hover:border-slate-500'
                                        }`}
                                        aria-pressed={isSelected}
                                      >
                                        <input
                                          type="checkbox"
                                          checked={isSelected}
                                          readOnly
                                          className="w-3 h-3 accent-amber-400 pointer-events-none"
                                        />
                                        <span>{j.name || j.username}</span>
                                      </button>
                                    );
                                  })
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 truncate pr-2">
                            <span className="text-xs text-slate-400 font-mono">
                              #{mod.order}
                            </span>
                            <span className="font-semibold text-slate-200 truncate">
                              {mod.name}
                            </span>
                            {mod.maxPenalty !== undefined && (
                              <span
                                className="text-xs font-mono px-1.5 py-0.5 rounded bg-amber-500/10 text-amber-300 border border-amber-500/30"
                                title={`Override para esta modalidad: ${mod.maxPenalty.toFixed(2)} pts`}
                              >
                                {mod.maxPenalty.toFixed(2)}
                              </span>
                            )}
                            {Array.isArray(mod.assignedJudgeIds) && mod.assignedJudgeIds.length > 0 ? (
                              <span
                                className="text-xs font-mono px-1.5 py-0.5 rounded bg-sky-500/10 text-sky-300 border border-sky-500/30"
                                title={`Panel: ${mod.assignedJudgeIds.length} juez(ces)`}
                              >
                                {mod.assignedJudgeIds.length} {mod.assignedJudgeIds.length === 1 ? 'juez' : 'jueces'}
                              </span>
                            ) : (
                              <span
                                className="text-xs font-mono px-1 py-0.5 text-slate-400"
                                title="Sin panel específico asignado"
                              >
                                Libre
                              </span>
                            )}
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => {
                                setEditingModId(mod.id);
                                setNewModName(mod.name);
                                setNewModMaxPenalty(mod.maxPenalty !== undefined ? mod.maxPenalty.toFixed(2) : '');
                                setEditingModJudges(Array.isArray(mod.assignedJudgeIds) ? [...mod.assignedJudgeIds] : []);
                              }}
                              className="p-1 text-slate-400 hover:text-amber-400"
                              title="Editar modalidad y límite"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => handleDeleteModality(cat.id, mod.id)}
                              className="p-1 text-slate-400 hover:text-rose-400"
                              title="Eliminar modalidad"
                            >
                              <Trash2 className="w-3 h-3" />
                            </button>
                          </div>
                        </>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Tab: Criteria */}
      {activeTab === 'criteria' && (
        <div className="space-y-6">
          {/* Card: Configuración de Escala */}
          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-4">
              <div>
                <h3 className="text-base font-bold text-white flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-amber-400" />
                  <span>Escala de Calificación de la Competencia</span>
                </h3>
                <p className="text-xs text-slate-400 mt-1">
                  Define el valor mínimo y máximo general que aplicará a los criterios de evaluación.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <span className="px-3 py-1 rounded-xl bg-slate-950 border border-slate-800 text-xs font-mono text-amber-400 font-bold">
                  Escala Actual: {effectiveMinScore.toFixed(2)} - {effectiveMaxScore.toFixed(2)} | Máx Pen: {effectiveMaxPenalty.toFixed(2)}
                </span>
              </div>
            </div>

            {onUpdateCompetition && (
              <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 pt-3 border-t border-slate-800/80 items-end">
                <div>
                  <label className="text-[11px] font-bold text-slate-300 block mb-1">
                    Nota Mínima General
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={minScoreInput}
                    onChange={(e) => setMinScoreInput(e.target.value)}
                    placeholder="5.00"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-amber-400 focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-300 block mb-1">
                    Nota Máxima General
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxScoreInput}
                    onChange={(e) => setMaxScoreInput(e.target.value)}
                    placeholder="10.00"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-amber-400 focus:outline-hidden"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-300 block mb-1">
                    Penalización Máxima
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxPenaltyInput}
                    onChange={(e) => setMaxPenaltyInput(e.target.value)}
                    placeholder="3.00 (predeterminado)"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-amber-400 focus:outline-hidden"
                  />
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={handleSaveCompetitionSettings}
                    disabled={isSavingCompetition}
                    className="w-full py-2 px-4 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition active:scale-95 disabled:opacity-50"
                  >
                    {isSavingCompetition ? 'Guardando...' : 'Guardar Escala'}
                  </button>
                </div>
              </div>
            )}

            {competitionSaveSuccess && (
              <p className="text-xs text-emerald-400 mt-2 font-medium flex items-center gap-1">
                <Check className="w-3.5 h-3.5" /> Escala actualizada correctamente.
              </p>
            )}
            {competitionSaveError && (
              <p className="text-xs text-rose-400 mt-2 font-medium flex items-center gap-1">
                <X className="w-3.5 h-3.5" /> {competitionSaveError}
              </p>
            )}
          </div>

          <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800">
            <div className="mb-4">
              <h3 className="text-base font-bold text-white">
                Criterios de Calificación Configurables (Hasta 10 Opciones)
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Los jueces evaluarán cada presentación según estos criterios con nota mínima {effectiveMinScore.toFixed(2)} y máxima {effectiveMaxScore.toFixed(2)}.
              </p>
            </div>

            <div className="space-y-2.5">
              {criteria.map((crit, index) => (
                <div
                  key={crit.id}
                  className="p-3 rounded-2xl bg-slate-950 border border-slate-800 flex items-center justify-between text-xs"
                >
                  {editingCritId === crit.id ? (
                    <div className="flex items-center gap-2 w-full">
                      <input
                        type="text"
                        value={editingCritName}
                        onChange={(e) => setEditingCritName(e.target.value)}
                        className="px-3 py-1.5 bg-slate-900 border border-amber-400 rounded-xl text-xs text-white flex-1"
                      />
                      <button
                        onClick={() => handleSaveCriterionName(crit.id)}
                        className="px-3 py-1.5 rounded-lg bg-emerald-500 text-slate-950 font-bold"
                      >
                        Guardar
                      </button>
                      <button
                        onClick={() => setEditingCritId(null)}
                        className="px-3 py-1.5 rounded-lg bg-slate-800 text-slate-300"
                      >
                        Cancelar
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="flex items-center gap-3">
                        <span className="w-6 h-6 rounded-lg bg-slate-800 text-amber-400 font-bold font-mono flex items-center justify-center text-xs">
                          {index + 1}
                        </span>
                        <span className="font-bold text-sm text-white">{crit.name}</span>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-[11px] text-slate-400 font-mono">
                          Rango: {effectiveMinScore.toFixed(2)} - {effectiveMaxScore.toFixed(2)}
                        </span>
                        <button
                          onClick={() => {
                            setEditingCritId(crit.id);
                            setEditingCritName(crit.name);
                          }}
                          className="px-2.5 py-1 rounded-lg bg-slate-800 text-slate-300 hover:text-amber-400 transition flex items-center gap-1 font-semibold"
                        >
                          <Edit2 className="w-3 h-3" />
                          <span>Editar</span>
                        </button>
                      </div>
                    </>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* Tab: Dancers */}
      {activeTab === 'dancers' && (
        <div className="space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              Bailarines y Grupos Inscritos ({dancers.length})
            </span>
            <div className="flex items-center gap-2">
              {onOpenImporter && (
                <button
                  type="button"
                  onClick={onOpenImporter}
                  className="px-4 py-2 min-h-[44px] rounded-xl bg-slate-800 hover:bg-slate-700 text-amber-300 font-bold text-xs flex items-center gap-1.5 transition active:scale-95 border border-slate-700 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400"
                  title="Abrir Centro de Importación Masiva"
                >
                  <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
                  <span>Importar Masivo</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setIsAddingDancer(!isAddingDancer)}
                className="px-4 py-2 min-h-[44px] rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition active:scale-95 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400"
              >
                <Plus className="w-4 h-4 shrink-0" aria-hidden="true" />
                <span>Registrar Individual</span>
              </button>
            </div>
          </div>

          {/* Add Dancer Form */}
          {isAddingDancer && (
            <form
              onSubmit={handleSaveNewDancer}
              className="p-5 rounded-2xl bg-slate-900 border border-slate-800 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3"
            >
              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Dorsal / N°
                </label>
                <input
                  type="text"
                  value={dancerBib}
                  onChange={(e) => setDancerBib(e.target.value)}
                  placeholder="Ej: 101 (opcional)"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Nombre del Artista / Grupo
                </label>
                <input
                  type="text"
                  value={dancerName}
                  onChange={(e) => setDancerName(e.target.value)}
                  placeholder="Ej: Sofía Martínez"
                  required
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Categoría
                </label>
                <select
                  value={dancerCatId}
                  onChange={(e) => {
                    setDancerCatId(e.target.value);
                    const cat = categories.find((c) => c.id === e.target.value);
                    if (cat && cat.modalities.length > 0) {
                      setDancerModId(cat.modalities[0].id);
                    }
                  }}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Modalidad
                </label>
                <select
                  value={dancerModId}
                  onChange={(e) => setDancerModId(e.target.value)}
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                >
                  {categories
                    .find((c) => c.id === dancerCatId)
                    ?.modalities.map((m) => (
                      <option key={m.id} value={m.id}>
                        {m.name}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="text-xs text-slate-400 font-semibold block mb-1">
                  Academia / País
                </label>
                <input
                  type="text"
                  value={dancerStudio}
                  onChange={(e) => setDancerStudio(e.target.value)}
                  placeholder="Ej: Urban Academy"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div className="sm:col-span-2 md:col-span-5 flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddingDancer(false)}
                  className="px-4 py-2 bg-slate-800 text-slate-300 rounded-xl text-xs font-semibold"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-amber-400 hover:bg-amber-300 text-slate-950 rounded-xl text-xs font-bold"
                >
                  Guardar Participante
                </button>
              </div>
            </form>
          )}

          {/* Dancers Table */}
          <div className="overflow-x-auto border border-slate-800 rounded-2xl bg-slate-900">
            <table className="w-full text-left text-xs">
              <thead className="bg-slate-950 text-slate-400 border-b border-slate-800">
                <tr>
                  <th className="p-3">Dorsal</th>
                  <th className="p-3">Nombre</th>
                  <th className="p-3">Categoría</th>
                  <th className="p-3">Modalidad</th>
                  <th className="p-3">Academia</th>
                  <th className="p-3">Estado</th>
                  <th className="p-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {dancers.map((d) => {
                  const cat = categories.find((c) => c.id === d.categoryId);
                  const mod = cat?.modalities.find((m) => m.id === d.modalityId);
                  const isOfficialAbsent = isDancerOfficiallyAbsent(d);
                  const judgeReports = scores.filter((s) => s.dancerId === d.id && s.didNotShow);

                  return (
                    <tr key={d.id} className="hover:bg-slate-850">
                      <td className="p-3 font-mono font-bold text-amber-400">
                        #{d.bibNumber}
                      </td>
                      <td className="p-3 font-bold text-white">{d.name}</td>
                      <td className="p-3 text-slate-300">{cat?.name || '-'}</td>
                      <td className="p-3 text-slate-300">{mod?.name || '-'}</td>
                      <td className="p-3 text-slate-400">{d.studioOrCountry || '-'}</td>
                      <td className="p-3">
                        {isOfficialAbsent ? (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-rose-500/20 text-rose-300 border border-rose-500/30"
                            title={`Ausencia oficial: ${d.officialAbsence?.reason || 'Sin motivo'} (Registrado por: ${d.officialAbsence?.confirmedByUserName || 'Admin'})`}
                          >
                            Ausente Oficial
                          </span>
                        ) : judgeReports.length > 0 ? (
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded text-xs font-bold bg-amber-500/20 text-amber-300 border border-amber-500/30"
                            title={`${judgeReports.length} juez(ces) reportaron inasistencia preliminar`}
                          >
                            Reporte Juez ({judgeReports.length})
                          </span>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-medium bg-emerald-500/10 text-emerald-400">
                            En competencia
                          </span>
                        )}
                      </td>
                      <td className="p-3 text-right">
                        <div className="flex items-center justify-end gap-2">
                          {onSetOfficialAbsence && (
                            <button
                              onClick={() => handleToggleOfficialAbsence(d)}
                              className={`px-2 py-1 rounded text-xs font-semibold transition ${
                                isOfficialAbsent
                                  ? 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                                  : 'bg-rose-950/40 hover:bg-rose-900/60 text-rose-300 border border-rose-900/50'
                              }`}
                              title={isOfficialAbsent ? 'Revocar ausencia oficial' : 'Declarar ausencia oficial'}
                            >
                              {isOfficialAbsent ? 'Revocar' : 'Ausencia'}
                            </button>
                          )}
                          <button
                            onClick={() => onDeleteDancer(d.id)}
                            className="p-1 text-slate-400 hover:text-rose-400 transition"
                            title="Eliminar"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Tab: Rondas (Step 3F) */}
      {activeTab === 'rounds' && (
        <RoundAdminPanel
          categories={categories}
          users={users}
          currentUser={
            currentUser || ({ id: 'unknown', username: 'unknown', name: 'Sesión', role: 'admin' } as User)
          }
          rounds={rounds}
        />
      )}

      {/* Tab: Penalties Audit Log */}
      {activeTab === 'penalties' && (
        <PenaltyAuditLog
          scores={scores}
          dancers={dancers}
          categories={categories}
          users={users}
        />
      )}

      {/* Tab: Competition Settings & Rules */}
      {activeTab === 'competition' && (
        <div className="space-y-6">
          <div className="p-6 rounded-3xl bg-slate-900 border border-slate-800">
            <div className="flex items-center gap-3 mb-4">
              <Sliders className="w-5 h-5 text-amber-400" />
              <div>
                <h2 className="text-lg font-bold text-white">
                  Configuración de la Competencia y Escala Oficial
                </h2>
                <p className="text-xs text-slate-400">
                  Establece la escala global y los parámetros de puntuación del torneo.
                </p>
              </div>
            </div>

            <div className="p-4 rounded-2xl bg-amber-500/10 border border-amber-500/20 text-xs text-amber-200 mb-6">
              <strong>Prioridad de configuración reglamentaria:</strong> Modalidad &rarr; Categoría &rarr; Competencia &rarr; 5.00 por defecto.
              <strong>Prioridad de configuración reglamentaria:</strong> Modalidad &rarr; Categoría &rarr; Competencia &rarr; Valor por defecto.
              La configuración establecida aquí aplica a todas las categorías y modalidades que no definan un override propio.
            </div>

            <div className="space-y-4 max-w-xl">
              <div>
                <label className="text-xs font-bold text-slate-300 block mb-1">
                  Nombre del Torneo / Competencia
                </label>
                <input
                  type="text"
                  value={competitionNameInput}
                  onChange={(e) => setCompetitionNameInput(e.target.value)}
                  placeholder="Ej: Campeonato Nacional de Danza"
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white focus:border-amber-400 focus:outline-hidden"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Nota Mínima General (ej. 5.00 o 6.00)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={minScoreInput}
                    onChange={(e) => setMinScoreInput(e.target.value)}
                    placeholder="5.00"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-amber-400 focus:outline-hidden"
                  />
                  <span className="text-xs text-slate-400 mt-1 block">
                    Escala mínima obligatoria para los jueces en la hoja de evaluación.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Nota Máxima General (ej. 10.00)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxScoreInput}
                    onChange={(e) => setMaxScoreInput(e.target.value)}
                    placeholder="10.00"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-amber-400 focus:outline-hidden"
                  />
                  <span className="text-xs text-slate-400 mt-1 block">
                    Límite superior por criterio.
                  </span>
                </div>

                <div>
                  <label className="text-xs font-bold text-slate-300 block mb-1">
                    Penalización Máxima (ej. 3.00)
                  </label>
                  <input
                    type="text"
                    inputMode="decimal"
                    value={maxPenaltyInput}
                    onChange={(e) => setMaxPenaltyInput(e.target.value)}
                    placeholder="3.00 (predeterminado)"
                    className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white font-mono focus:border-amber-400 focus:outline-hidden"
                  />
                  <span className="text-xs text-slate-400 mt-1 block">
                    Límite de deducción. Vacío hereda el valor por defecto (3.00).
                  </span>
                </div>
              </div>

              {competitionSaveSuccess && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 text-xs flex items-center gap-2">
                  <Check className="w-4 h-4 text-emerald-400 shrink-0" />
                  <span>Configuración de competencia guardada exitosamente.</span>
                </div>
              )}

              {competitionSaveError && (
                <div className="p-3 rounded-xl bg-rose-500/10 border border-rose-500/30 text-rose-300 text-xs flex items-center gap-2">
                  <X className="w-4 h-4 text-rose-400 shrink-0" />
                  <span>{competitionSaveError}</span>
                </div>
              )}

              {onUpdateCompetition && (
                <button
                  type="button"
                  onClick={handleSaveCompetitionSettings}
                  disabled={isSavingCompetition}
                  className="px-6 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs transition active:scale-95 disabled:opacity-50 flex items-center gap-2"
                >
                  <Sliders className="w-4 h-4" />
                  <span>{isSavingCompetition ? 'Guardando...' : 'Guardar Configuración'}</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
