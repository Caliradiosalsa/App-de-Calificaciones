import React, { useState, useEffect } from 'react';
import { User } from '../types/scoring';
import { PWAInstallButton } from './PWAInstallButton';
import { Award, LogOut, Shield, UserCheck, Users, Layers, Bell, BellRing } from 'lucide-react';
import { notificationService } from '../services/notifications';

interface HeaderProps {
  currentUser: User | null;
  activeTab: 'scoring' | 'categories' | 'podium' | 'admin' | 'superadmin';
  setActiveTab: (tab: 'scoring' | 'categories' | 'podium' | 'admin' | 'superadmin') => void;
  onLogout: () => void;
  selectedRoundName?: string;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  activeTab,
  setActiveTab,
  onLogout,
  selectedRoundName,
}) => {
  const [notifPermission, setNotifPermission] = useState<string>('default');

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setNotifPermission(notificationService.getPermissionStatus());
    }
  }, []);

  const handleRequestNotifications = async () => {
    const granted = await notificationService.requestPermission();
    setNotifPermission(granted ? 'granted' : 'denied');
    if (granted) {
      notificationService.notify(
        'Notificaciones Activadas',
        'Recibirás alertas inmediatas de rondas de votación y avisos de la administración.',
        'round'
      );
    }
  };

  const navItems = (
    <>
      {currentUser?.role === 'judge' && (
        <>
          <button
            onClick={() => setActiveTab('categories')}
            className={`flex-1 sm:flex-none px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold rounded-xl transition flex items-center justify-center gap-1 min-w-0 ${
              activeTab === 'categories'
                ? 'bg-amber-400 text-slate-950 shadow-md ring-1 ring-amber-300'
                : 'bg-slate-900/80 sm:bg-transparent text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
            title="Seleccionar Categoría y Modalidad"
          >
            <Layers className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Categorías</span>
          </button>

          <button
            onClick={() => setActiveTab('scoring')}
            className={`flex-1 sm:flex-none px-2 sm:px-3.5 py-1.5 text-[11px] sm:text-xs font-bold rounded-xl transition flex items-center justify-center gap-1 min-w-0 ${
              activeTab === 'scoring'
                ? 'bg-amber-400 text-slate-950 shadow-md ring-1 ring-amber-300'
                : 'bg-slate-900/80 sm:bg-transparent text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
            title="Planilla de Calificación"
          >
            <UserCheck className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Calificar</span>
          </button>
        </>
      )}

      <button
        onClick={() => setActiveTab('podium')}
        className={`flex-1 sm:flex-none px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold rounded-xl transition flex items-center justify-center gap-1 min-w-0 ${
          activeTab === 'podium'
            ? 'bg-amber-400 text-slate-950 shadow-md ring-1 ring-amber-300'
            : 'bg-slate-900/80 sm:bg-transparent text-slate-400 hover:text-white hover:bg-slate-800'
        }`}
        title="Podio de Ganadores y Mesa de Debate"
      >
        <Award className="w-3.5 h-3.5 shrink-0" />
        <span className="truncate">Podio & Debate</span>
      </button>

      {(currentUser?.role === 'admin' || currentUser?.role === 'superadmin') && (
        <button
          onClick={() => setActiveTab('admin')}
          className={`flex-1 sm:flex-none px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold rounded-xl transition flex items-center justify-center gap-1 min-w-0 ${
            activeTab === 'admin'
              ? 'bg-amber-400 text-slate-950 shadow-md ring-1 ring-amber-300'
              : 'bg-slate-900/80 sm:bg-transparent text-slate-400 hover:text-white hover:bg-slate-800'
          }`}
          title="Panel de Administración"
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">Admin</span>
        </button>
      )}

      {currentUser?.role === 'superadmin' && (
        <button
          onClick={() => setActiveTab('superadmin')}
          className={`flex-1 sm:flex-none px-2 sm:px-3 py-1.5 text-[11px] sm:text-xs font-bold rounded-xl transition flex items-center justify-center gap-1 min-w-0 ${
            activeTab === 'superadmin'
              ? 'bg-purple-500 text-slate-950 font-black shadow-md'
              : 'bg-slate-900/80 sm:bg-transparent text-purple-300 hover:text-white hover:bg-purple-950/40'
          }`}
          title="Super Administrador"
        >
          <Shield className="w-3.5 h-3.5 shrink-0" />
          <span className="truncate">SuperAdmin</span>
        </button>
      )}
    </>
  );

  return (
    <header className="sticky top-0 z-40 w-full max-w-full overflow-hidden bg-slate-950/95 backdrop-blur-md border-b border-slate-800/80 px-3 sm:px-6 py-2">
      <div className="max-w-7xl mx-auto flex flex-col gap-2">
        {/* Top Bar: Brand, Notification Bell, User & Logout */}
        <div className="flex items-center justify-between gap-3">
          {/* Brand Wordmark & Round Name */}
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-gradient-to-tr from-amber-500 to-amber-300 flex items-center justify-center text-slate-950 font-black text-sm shadow-md shrink-0">
              DJ
            </div>
            <div className="flex flex-col min-w-0 truncate">
              <span className="text-sm sm:text-base font-black tracking-tight text-white whitespace-nowrap">
                DanzaJuez
              </span>
              {selectedRoundName && (
                <span className="text-[10px] sm:text-xs text-amber-400 font-semibold truncate max-w-[150px] sm:max-w-xs">
                  {selectedRoundName}
                </span>
              )}
            </div>
          </div>

          {/* Desktop Navigation (visible on lg screens inline) */}
          <nav className="hidden lg:flex items-center gap-1.5">
            {navItems}
          </nav>

          {/* Actions & User Info */}
          <div className="flex items-center gap-2 sm:gap-3 shrink-0">
            {/* Notification Alert Toggle */}
            <button
              onClick={handleRequestNotifications}
              className={`px-2.5 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition border ${
                notifPermission === 'granted'
                  ? 'bg-emerald-950/60 text-emerald-400 border-emerald-800/60 hover:bg-emerald-900/60'
                  : 'bg-slate-900 text-amber-400/90 border-slate-800 hover:border-amber-400/50'
              }`}
              title={
                notifPermission === 'granted'
                  ? 'Notificaciones activas para rondas y avisos'
                  : 'Activar notificaciones para avisos importantes'
              }
            >
              {notifPermission === 'granted' ? (
                <BellRing className="w-4 h-4 text-emerald-400 animate-pulse" />
              ) : (
                <Bell className="w-4 h-4" />
              )}
              <span className="hidden xs:inline sm:inline text-[11px] font-bold">
                {notifPermission === 'granted' ? 'Alertas Activas' : 'Activar Alertas'}
              </span>
            </button>

            {/* MODO APP PWA: Only visible on large desktop (xl+) */}
            <div className="hidden xl:flex items-center">
              <PWAInstallButton />
            </div>

            {currentUser && (
              <div className="flex items-center gap-2 pl-1 border-l border-slate-800/80">
                <div className="flex flex-col items-end text-right">
                  <span className="text-xs font-bold text-white leading-tight max-w-[100px] sm:max-w-[160px] truncate">
                    {currentUser.name}
                  </span>
                  <span className="text-[10px] text-amber-400/90 font-mono font-medium">
                    {currentUser.role === 'judge' ? `Juez #${currentUser.judgeIndex}` : currentUser.role}
                  </span>
                </div>
                <button
                  onClick={onLogout}
                  className="p-1.5 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-slate-900 border border-slate-800 transition"
                  title="Cerrar sesión"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile & Tablet Navigation Row: Always fully visible without clipping or overflow */}
        <nav className="grid grid-flow-col auto-cols-fr gap-1 sm:gap-2 lg:hidden w-full pt-1.5 border-t border-slate-800/60">
          {navItems}
        </nav>
      </div>
    </header>
  );
};
