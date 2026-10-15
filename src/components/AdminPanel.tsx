import React, { useState } from 'react';
import { Category, Modality, Criterion, Dancer, ScoreSubmission, User } from '../types/scoring';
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
} from 'lucide-react';
import { PenaltyAuditLog } from './PenaltyAuditLog';

interface AdminPanelProps {
  categories: Category[];
  criteria: Criterion[];
  dancers: Dancer[];
  scores?: ScoreSubmission[];
  users?: User[];
  onUpdateCategories: (categories: Category[]) => Promise<void>;
  onUpdateCriteria: (criteria: Criterion[]) => Promise<void>;
  onAddOrUpdateDancer: (dancer: Dancer) => Promise<void>;
  onDeleteDancer: (dancerId: string) => Promise<void>;
  onOpenImporter: () => void;
}

export const AdminPanel: React.FC<AdminPanelProps> = ({
  categories,
  criteria,
  dancers,
  scores = [],
  users = [],
  onUpdateCategories,
  onUpdateCriteria,
  onAddOrUpdateDancer,
  onDeleteDancer,
  onOpenImporter,
}) => {
  const [activeTab, setActiveTab] = useState<'categories' | 'criteria' | 'dancers' | 'penalties'>('categories');

  // Category & Modality editing state
  const [editingCatId, setEditingCatId] = useState<string | null>(null);
  const [newCatName, setNewCatName] = useState('');
  const [editingModId, setEditingModId] = useState<string | null>(null);
  const [newModName, setNewModName] = useState('');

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
    const updated = categories.map((c) => (c.id === catId ? { ...c, name: newCatName.trim() } : c));
    await onUpdateCategories(updated);
    setEditingCatId(null);
    setNewCatName('');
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
    const updated = categories.map((c) => {
      if (c.id === catId) {
        return {
          ...c,
          modalities: c.modalities.map((m) => (m.id === modId ? { ...m, name: newModName.trim() } : m)),
        };
      }
      return c;
    });
    await onUpdateCategories(updated);
    setEditingModId(null);
    setNewModName('');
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
    if (!dancerBib.trim() || !dancerName.trim()) return;

    const newDancer: Dancer = {
      id: `dan-${Date.now()}`,
      bibNumber: dancerBib.trim(),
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

  return (
    <div className="max-w-5xl w-full mx-auto px-3 sm:px-4 py-6 pb-24 max-w-full overflow-x-hidden">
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

        <button
          onClick={onOpenImporter}
          className="px-4 py-2.5 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-md transition self-start sm:self-auto active:scale-95 shrink-0"
        >
          <FileSpreadsheet className="w-4 h-4" />
          <span>Importar Excel / Word / Drive</span>
        </button>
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
                    <div className="flex items-center gap-2 flex-1 mr-4">
                      <input
                        type="text"
                        value={newCatName}
                        onChange={(e) => setNewCatName(e.target.value)}
                        className="px-3 py-1.5 bg-slate-950 border border-amber-400 rounded-lg text-xs text-white flex-1"
                      />
                      <button
                        onClick={() => handleSaveCategoryName(cat.id)}
                        className="p-1.5 rounded-lg bg-emerald-500 text-slate-950"
                      >
                        <Check className="w-4 h-4" />
                      </button>
                      <button
                        onClick={() => setEditingCatId(null)}
                        className="p-1.5 rounded-lg bg-slate-800 text-slate-300"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-bold text-amber-400">
                        CAT #{cat.order}
                      </span>
                      <h3 className="text-base font-bold text-white">{cat.name}</h3>
                      <button
                        onClick={() => {
                          setEditingCatId(cat.id);
                          setNewCatName(cat.name);
                        }}
                        className="p-1 text-slate-400 hover:text-amber-400"
                        title="Editar nombre"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  )}

                  <button
                    onClick={() => handleDeleteCategory(cat.id)}
                    className="p-1 text-slate-500 hover:text-rose-400 transition"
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
                        <div className="flex items-center gap-1 w-full">
                          <input
                            type="text"
                            value={newModName}
                            onChange={(e) => setNewModName(e.target.value)}
                            className="px-2 py-1 bg-slate-900 border border-amber-400 rounded-md text-xs text-white flex-1"
                          />
                          <button
                            onClick={() => handleSaveModalityName(cat.id, mod.id)}
                            className="p-1 text-emerald-400"
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => setEditingModId(null)}
                            className="p-1 text-slate-400"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-2 truncate pr-2">
                            <span className="text-[10px] text-slate-500 font-mono">
                              #{mod.order}
                            </span>
                            <span className="font-semibold text-slate-200 truncate">
                              {mod.name}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              onClick={() => {
                                setEditingModId(mod.id);
                                setNewModName(mod.name);
                              }}
                              className="p-1 text-slate-500 hover:text-amber-400"
                            >
                              <Edit2 className="w-3 h-3" />
                            </button>
                            <button
                              onClick={() => handleDeleteModality(cat.id, mod.id)}
                              className="p-1 text-slate-500 hover:text-rose-400"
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
        <div className="p-5 rounded-3xl bg-slate-900 border border-slate-800">
          <div className="mb-4">
            <h3 className="text-base font-bold text-white">
              Criterios de Calificación Configurables (Hasta 10 Opciones)
            </h3>
            <p className="text-xs text-slate-400 mt-1">
              Los jueces evaluarán cada presentación según estos criterios con nota mínima 5.00 y máxima 10.00.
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
                      <span className="text-[11px] text-slate-500 font-mono">
                        Rango: 5.00 - 10.00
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
      )}

      {/* Tab: Dancers */}
      {activeTab === 'dancers' && (
        <div className="space-y-6">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300 uppercase tracking-wider">
              Bailarines y Grupos Inscritos ({dancers.length})
            </span>
            <button
              onClick={() => setIsAddingDancer(!isAddingDancer)}
              className="px-4 py-2 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-bold text-xs flex items-center gap-1.5 transition active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Registrar Individual</span>
            </button>
          </div>

          {/* Add Dancer Form */}
          {isAddingDancer && (
            <form
              onSubmit={handleSaveNewDancer}
              className="p-5 rounded-2xl bg-slate-900 border border-slate-800 grid grid-cols-1 sm:grid-cols-2 md:grid-cols-5 gap-3"
            >
              <div>
                <label className="text-[10px] text-slate-400 font-semibold block mb-1">
                  Dorsal / N°
                </label>
                <input
                  type="text"
                  value={dancerBib}
                  onChange={(e) => setDancerBib(e.target.value)}
                  placeholder="Ej: 101"
                  required
                  className="w-full px-3 py-2 bg-slate-950 border border-slate-700 rounded-xl text-xs text-white"
                />
              </div>

              <div>
                <label className="text-[10px] text-slate-400 font-semibold block mb-1">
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
                <label className="text-[10px] text-slate-400 font-semibold block mb-1">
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
                <label className="text-[10px] text-slate-400 font-semibold block mb-1">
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
                <label className="text-[10px] text-slate-400 font-semibold block mb-1">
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
                  <th className="p-3 text-right">Acción</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/60">
                {dancers.map((d) => {
                  const cat = categories.find((c) => c.id === d.categoryId);
                  const mod = cat?.modalities.find((m) => m.id === d.modalityId);

                  return (
                    <tr key={d.id} className="hover:bg-slate-850">
                      <td className="p-3 font-mono font-bold text-amber-400">
                        #{d.bibNumber}
                      </td>
                      <td className="p-3 font-bold text-white">{d.name}</td>
                      <td className="p-3 text-slate-300">{cat?.name || '-'}</td>
                      <td className="p-3 text-slate-300">{mod?.name || '-'}</td>
                      <td className="p-3 text-slate-400">{d.studioOrCountry || '-'}</td>
                      <td className="p-3 text-right">
                        <button
                          onClick={() => onDeleteDancer(d.id)}
                          className="p-1 text-slate-500 hover:text-rose-400 transition"
                          title="Eliminar"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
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
    </div>
  );
};
