import React, { useState, useEffect } from 'react';
import { User } from '../types/scoring';
import { PWAInstallButton } from './PWAInstallButton';
import {
  Award,
  LogOut,
  Shield,
  UserCheck,
  Users,
  Layers,
  Bell,
  BellRing,
  Wifi,
  WifiOff,
  RefreshCw,
  FileSpreadsheet,
  Download,
} from 'lucide-react';
import { notificationService } from '../services/notifications';
import { api } from '../services/api';

interface HeaderProps {
  currentUser: User | null;
  activeTab: 'scoring' | 'categories' | 'podium' | 'admin' | 'superadmin';
  setActiveTab: (tab: 'scoring' | 'categories' | 'podium' | 'admin' | 'superadmin') => void;
  onLogout: () => void;
  selectedRoundName?: string;
  onOpenExportCenter?: () => void;
}

export const Header: React.FC<HeaderProps> = ({
  currentUser,
  activeTab,
  setActiveTab,
  onLogout,
  selectedRoundName,
  onOpenExportCenter,
}) => {
  const [notifPermission, setNotifPermission] = useState<string>('default');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [pendingSyncCount, setPendingSyncCount] = useState<number>(0);

  useEffect(() => {
    if (typeof window !== 'undefined') {
      setNotifPermission(notificationService.getPermissionStatus());

      const handleOnline = () => setIsOnline(true);
      const handleOffline = () => setIsOnline(false);

      window.addEventListener('online', handleOnline);
      window.addEventListener('offline', handleOffline);

      // Periodically check queue status
      const checkQueue = async () => {
        try {
          const queue = await api.getSyncQueue().getAll();
          const pending = queue.filter(
            (i) => i.status === 'pending' || i.status === 'sending'
          ).length;
          setPendingSyncCount(pending);
        } catch {}
      };

      checkQueue();
      const interval = setInterval(checkQueue, 3000);

      return () => {
        window.removeEventListener('online', handleOnline);
        window.removeEventListener('offline', handleOffline);
        clearInterval(interval);
      };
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

  // Determine contextual subtitle based on activeTab
  const getContextLabel = () => {
    if (activeTab === 'scoring' || activeTab === 'podium') {
      return selectedRoundName || 'Evaluación en vivo';
    }
    if (activeTab === 'admin') {
      return 'Mesa de Control';
    }
    if (activeTab === 'superadmin') {
      return 'Supervisión del Sistema';
    }
    return 'Catálogo de Rondas';
  };

  const navItems = (
    <>
      {currentUser?.role === 'judge' && (
        <>
          <button
            type="button"
            onClick={() => setActiveTab('categories')}
            aria-current={activeTab === 'categories' ? 'page' : undefined}
            className={`flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 ${
              activeTab === 'categories'
                ? 'bg-amber-400 text-slate-950 shadow-sm ring-1 ring-amber-300'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Seleccionar Categoría y Modalidad"
          >
            <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Categorías</span>
            {activeTab === 'categories' && <span className="sr-only"> (vista activa)</span>}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('scoring')}
            aria-current={activeTab === 'scoring' ? 'page' : undefined}
            className={`flex-1 md:flex-none px-3.5 min-h-11 py-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 ${
              activeTab === 'scoring'
                ? 'bg-amber-400 text-slate-950 shadow-sm ring-1 ring-amber-300'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Planilla de Calificación"
          >
            <UserCheck className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Calificar</span>
            {activeTab === 'scoring' && <span className="sr-only"> (vista activa)</span>}
          </button>
        </>
      )}

      {/* Admin / SuperAdmin can also navigate to categories & scoring if active */}
      {(currentUser?.role === 'admin' || currentUser?.role === 'superadmin') && (
        <>
          {currentUser?.role === 'superadmin' && (
            <button
              type="button"
              onClick={() => setActiveTab('superadmin')}
              aria-current={activeTab === 'superadmin' ? 'page' : undefined}
              className={`flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-purple-400 ${
                activeTab === 'superadmin'
                  ? 'bg-purple-500 text-slate-950 font-black shadow-sm ring-1 ring-purple-300'
                  : 'text-purple-300 hover:text-white hover:bg-purple-950/40'
              }`}
              title="Super Administrador"
            >
              <Shield className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">SuperAdmin</span>
              {activeTab === 'superadmin' && <span className="sr-only"> (vista activa)</span>}
            </button>
          )}

          <button
            type="button"
            onClick={() => setActiveTab('admin')}
            aria-current={activeTab === 'admin' ? 'page' : undefined}
            className={`flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 ${
              activeTab === 'admin'
                ? 'bg-amber-400 text-slate-950 shadow-sm ring-1 ring-amber-300'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Panel de Administración"
          >
            <Users className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Admin</span>
            {activeTab === 'admin' && <span className="sr-only"> (vista activa)</span>}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('categories')}
            aria-current={activeTab === 'categories' ? 'page' : undefined}
            className={`flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 ${
              activeTab === 'categories'
                ? 'bg-amber-400 text-slate-950 shadow-sm ring-1 ring-amber-300'
                : 'text-slate-300 hover:text-white hover:bg-slate-800'
            }`}
            title="Catálogo de Rondas"
          >
            <Layers className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span className="truncate">Rondas</span>
            {activeTab === 'categories' && <span className="sr-only"> (vista activa)</span>}
          </button>

          {activeTab === 'scoring' && (
            <button
              type="button"
              onClick={() => setActiveTab('scoring')}
              aria-current="page"
              className="flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl bg-amber-400 text-slate-950 shadow-sm ring-1 ring-amber-300 transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400"
              title="Planilla de Calificación activa"
            >
              <FileSpreadsheet className="w-4 h-4 shrink-0" aria-hidden="true" />
              <span className="truncate">Planilla</span>
              <span className="sr-only"> (vista activa)</span>
            </button>
          )}

          {onOpenExportCenter && (
            <button
              type="button"
              onClick={onOpenExportCenter}
              className="flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl text-amber-300 hover:text-white hover:bg-slate-800 transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400"
              title="Centro Oficial de Exportación de Resultados"
            >
              <Download className="w-4 h-4 shrink-0 text-amber-400" aria-hidden="true" />
              <span className="truncate">Exportar</span>
            </button>
          )}
        </>
      )}

      <button
        type="button"
        onClick={() => setActiveTab('podium')}
        aria-current={activeTab === 'podium' ? 'page' : undefined}
        className={`flex-1 md:flex-none px-3 min-h-11 py-2 text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 min-w-0 focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 ${
          activeTab === 'podium'
            ? 'bg-amber-400 text-slate-950 shadow-sm ring-1 ring-amber-300'
            : 'text-slate-300 hover:text-white hover:bg-slate-800'
        }`}
        title="Podio de Ganadores y Mesa de Debate"
      >
        <Award className="w-4 h-4 shrink-0" aria-hidden="true" />
        <span className="truncate">Podio & Debate</span>
        {activeTab === 'podium' && <span className="sr-only"> (vista activa)</span>}
      </button>
    </>
  );

  return (
    <header className="sticky top-0 z-40 w-full bg-slate-950/95 backdrop-blur-md border-b border-slate-800 px-4 sm:px-6 py-2.5">
      <div className="max-w-6xl mx-auto flex flex-col gap-2">
        {/* Top Bar: Brand, Status, User & Logout */}
        <div className="flex items-center justify-between gap-3">
          {/* Brand Identity & Context */}
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-amber-400 flex items-center justify-center text-slate-950 font-black text-sm shadow-sm shrink-0">
              DJ
            </div>
            <div className="flex flex-col min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-sm sm:text-base font-black tracking-tight text-white whitespace-nowrap">
                  DanzaJuez
                </span>
                <span className="text-[10px] font-mono font-bold px-1.5 py-0.2 rounded bg-slate-800 text-amber-400 border border-slate-700 hidden sm:inline">
                  PRO
                </span>
              </div>
              <span className="text-xs text-slate-400 font-medium truncate max-w-[140px] sm:max-w-xs">
                {getContextLabel()}
              </span>
            </div>
          </div>

          {/* Desktop Navigation (visible on md+ screens inline) */}
          <nav aria-label="Navegación principal" className="hidden md:flex items-center gap-1.5">
            {navItems}
          </nav>

          {/* Actions: Connection Status, Notification Bell, User & Logout */}
          <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
            {/* Live Connection & Sync Status Indicator */}
            {isOnline ? (
              pendingSyncCount > 0 ? (
                <div
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-950/40 border border-amber-600/40 text-amber-300 text-xs"
                  title={`${pendingSyncCount} calificaciones pendientes en cola de sincronización local`}
                >
                  <RefreshCw className="w-3.5 h-3.5 animate-spin text-amber-400 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-bold font-mono">Sync ({pendingSyncCount})</span>
                </div>
              ) : (
                <div
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-slate-300 text-xs"
                  title="Conexión en línea activa con el servidor"
                >
                  <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0" aria-hidden="true" />
                  <span className="text-[11px] font-medium text-slate-300 hidden lg:inline">En línea</span>
                  <span className="sr-only">Conexión en línea activa</span>
                </div>
              )
            ) : (
              <div
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-rose-950/60 border border-rose-800 text-rose-300 text-xs"
                title="Sin conexión a Internet o red compartida. Las notas se guardan de forma segura en almacenamiento local."
              >
                <WifiOff className="w-3.5 h-3.5 text-rose-400 shrink-0" aria-hidden="true" />
                <span className="text-[11px] font-bold text-rose-300">Offline</span>
                <span className="sr-only">Modo local sin conexión</span>
              </div>
            )}

            {/* Notification Alert Toggle */}
            <button
              type="button"
              onClick={handleRequestNotifications}
              className={`min-w-11 min-h-11 px-2.5 py-2 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition border focus:outline-hidden focus-visible:ring-2 focus-visible:ring-amber-400 ${
                notifPermission === 'granted'
                  ? 'bg-emerald-950/60 text-emerald-300 border-emerald-800/60 hover:bg-emerald-900/60'
                  : 'bg-slate-900 text-slate-300 border-slate-800 hover:border-slate-700 hover:text-white'
              }`}
              title={
                notifPermission === 'granted'
                  ? 'Notificaciones activas para rondas y avisos'
                  : 'Activar notificaciones para avisos importantes'
              }
            >
              {notifPermission === 'granted' ? (
                <BellRing className="w-4 h-4 text-emerald-400 animate-pulse" aria-hidden="true" />
              ) : (
                <Bell className="w-4 h-4 text-slate-400" aria-hidden="true" />
              )}
              <span className="sr-only sm:not-sr-only text-[11px] font-bold">
                {notifPermission === 'granted' ? 'Alertas' : 'Avisos'}
              </span>
            </button>

            {/* PWA Install Button (Compact) */}
            <div className="hidden xl:flex items-center">
              <PWAInstallButton />
            </div>

            {/* Current User & Logout */}
            {currentUser && (
              <div className="flex items-center gap-2 pl-2 border-l border-slate-800">
                <div className="flex flex-col items-end text-right">
                  <span className="text-xs font-bold text-white leading-tight max-w-[100px] sm:max-w-[150px] truncate">
                    {currentUser.name}
                  </span>
                  <span className="text-[10px] text-amber-400 font-mono font-bold uppercase tracking-wider">
                    {currentUser.role === 'judge' ? `Juez #${currentUser.judgeIndex}` : currentUser.role}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={onLogout}
                  className="min-w-11 min-h-11 p-2.5 rounded-xl text-slate-400 hover:text-rose-400 hover:bg-slate-900 border border-slate-800 transition focus:outline-hidden focus-visible:ring-2 focus-visible:ring-rose-400 flex items-center justify-center"
                  title="Cerrar sesión"
                  aria-label="Cerrar sesión"
                >
                  <LogOut className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Mobile Navigation Row (< md screens) */}
        <nav
          aria-label="Navegación móvil"
          className="grid grid-flow-col auto-cols-fr gap-1 sm:gap-2 md:hidden w-full pt-1.5 border-t border-slate-800/80"
        >
          {navItems}
        </nav>
      </div>
    </header>
  );
};
