import React, { useState } from 'react';
import { User } from '../types/scoring';
import { KeyRound, Lock, ShieldCheck, UserCheck, AlertCircle, Eye, EyeOff, Loader2 } from 'lucide-react';
import { api } from '../services/api';

interface LoginModalProps {
  users: User[];
  onLogin: (user: User) => void;
}

export const LoginModal: React.FC<LoginModalProps> = ({ users, onLogin }) => {
  const [selectedUserId, setSelectedUserId] = useState<string>(users[2]?.id || '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedUser = users.find((u) => u.id === selectedUserId) || users[0];

  const handleQuickSelect = (u: User) => {
    setSelectedUserId(u.id);
    setPassword('');
    setError(null);
  };

  const handleFormSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedUser) return;

    setLoading(true);
    setError(null);

    const res = await api.login(selectedUser.username, password);
    setLoading(false);

    if (!res.success || !res.user) {
      setError(res.error || 'Credenciales incorrectas o usuario no autorizado.');
      return;
    }

    onLogin(res.user);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/90 backdrop-blur-sm overflow-y-auto">
      <div className="w-full max-w-2xl bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl text-slate-100 my-8">
        {/* Brand header */}
        <div className="text-center max-w-md mx-auto mb-6">
          <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-gradient-to-tr from-amber-500 to-amber-300 text-slate-950 font-black text-xl mb-3 shadow-lg shadow-amber-500/10">
            DJ
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-white">
            Sistema de Calificación de Danza
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Selecciona tu rol o cuenta de juez asignada para ingresar al sistema
          </p>
        </div>

        {/* Quick selector grid for 10 judges */}
        <div className="mb-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5 flex items-center gap-1.5">
            <UserCheck className="w-3.5 h-3.5 text-amber-400" />
            <span>Mesa de Jueces Oficiales (10 Puestos)</span>
          </div>
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
            {users
              .filter((u) => u.role === 'judge')
              .map((judge) => {
                const isSelected = selectedUserId === judge.id;
                return (
                  <button
                    key={judge.id}
                    type="button"
                    onClick={() => handleQuickSelect(judge)}
                    className={`min-h-11 p-2.5 rounded-xl text-left border transition relative flex flex-col justify-between focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                      isSelected
                        ? 'bg-amber-400/10 border-amber-400 text-white shadow-sm ring-1 ring-amber-400/30'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] font-bold text-amber-400">
                        JUEZ #{judge.judgeIndex}
                      </span>
                      {isSelected && <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />}
                    </div>
                    <span className="text-xs font-medium truncate mt-1 text-slate-200">
                      {judge.name.replace(/Juez \d+ - /, '')}
                    </span>
                    <span className="text-[10px] text-slate-500 font-mono mt-0.5">
                      {judge.username}
                    </span>
                  </button>
                );
              })}
          </div>
        </div>

        {/* Administration quick selection */}
        <div className="mb-6">
          <div className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2.5 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
            <span>Mesa de Control & Administración</span>
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {users
              .filter((u) => u.role === 'admin' || u.role === 'superadmin')
              .map((adminUser) => {
                const isSelected = selectedUserId === adminUser.id;
                const isSuper = adminUser.role === 'superadmin';
                return (
                  <button
                    key={adminUser.id}
                    type="button"
                    onClick={() => handleQuickSelect(adminUser)}
                    className={`min-h-11 p-3 rounded-xl text-left border transition flex items-center justify-between focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                      isSelected
                        ? isSuper
                          ? 'bg-purple-500/15 border-purple-400 text-white ring-1 ring-purple-400/30'
                          : 'bg-blue-500/15 border-blue-400 text-white ring-1 ring-blue-400/30'
                        : 'bg-slate-950/60 border-slate-800 text-slate-300 hover:border-slate-700 hover:bg-slate-800/50'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-2">
                        <span className={`text-xs font-bold ${isSuper ? 'text-purple-400' : 'text-blue-400'}`}>
                          {isSuper ? 'SUPERADMINISTRADOR' : 'ADMINISTRADOR'}
                        </span>
                        <span className="text-[10px] text-slate-500 font-mono">({adminUser.username})</span>
                      </div>
                      <span className="text-xs text-slate-300 block mt-0.5">{adminUser.name}</span>
                    </div>
                    {isSelected && (
                      <span className={`w-2 h-2 rounded-full ${isSuper ? 'bg-purple-400' : 'bg-blue-400'}`} />
                    )}
                  </button>
                );
              })}
          </div>
        </div>

        {/* Authentication submission form */}
        <form onSubmit={handleFormSubmit} className="pt-4 border-t border-slate-800">
          <div className="flex flex-col sm:flex-row items-center gap-3">
            <div className="relative w-full flex-1">
              <div className="absolute inset-y-0 left-0 pl-3 flex items-center pointer-events-none text-slate-400">
                <Lock className="w-4 h-4" />
              </div>
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={`Clave de ${selectedUser?.name || 'usuario'}`}
                className="w-full pl-9 pr-10 min-h-11 py-2.5 bg-slate-950 border border-slate-700 rounded-xl text-base sm:text-sm text-white placeholder-slate-500 focus:outline-2 focus:outline-offset-2 focus:outline-amber-400 focus:border-amber-400 focus:ring-1 focus:ring-amber-400"
                required
                aria-label={`Clave de ${selectedUser?.name || 'usuario'}`}
              />
              <button
                type="button"
                onClick={() => setShowPassword(!showPassword)}
                className="absolute inset-y-0 right-0 w-11 px-3 flex items-center justify-center text-slate-400 hover:text-white focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-amber-400"
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                title={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
              >
                {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>

            <button
              type="submit"
              disabled={loading}
              className={`w-full sm:w-auto px-6 min-h-11 py-2.5 rounded-xl font-bold text-sm shadow-md transition flex items-center justify-center gap-2 shrink-0 active:scale-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400 ${
                loading
                  ? 'bg-amber-500/50 text-slate-900 cursor-not-allowed'
                  : 'bg-amber-400 hover:bg-amber-300 text-slate-950'
              }`}
            >
              {loading ? <Loader2 className="w-4 h-4 animate-spin" /> : <KeyRound className="w-4 h-4" />}
              <span>{loading ? 'Verificando...' : `Ingresar como ${selectedUser?.name.split(' - ')[0]}`}</span>
            </button>
          </div>

          {error && (
            <div className="mt-3 flex items-center gap-2 text-rose-400 text-xs bg-rose-950/40 border border-rose-900/50 p-2.5 rounded-xl">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="mt-3 text-center">
            <span className="text-[11px] text-slate-500">
              * Las claves pueden ser editadas por el Superadministrador en su panel de control.
            </span>
          </div>
        </form>
      </div>
    </div>
  );
};
