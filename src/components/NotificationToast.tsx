import React, { useEffect, useState } from 'react';
import {
  AppNotification,
  notificationService,
} from '../services/notifications';
import {
  Bell,
  BellRing,
  CheckCircle,
  Megaphone,
  MessageSquare,
  ShieldAlert,
  Vote,
  X,
} from 'lucide-react';

export const NotificationToast: React.FC = () => {
  const [notifications, setNotifications] = useState<AppNotification[]>([]);

  useEffect(() => {
    const unsubscribe = notificationService.subscribe((notif) => {
      setNotifications((prev) => [notif, ...prev.slice(0, 4)]);

      // Auto-dismiss after 6 seconds
      setTimeout(() => {
        setNotifications((prev) => prev.filter((n) => n.id !== notif.id));
      }, 6000);
    });

    return () => unsubscribe();
  }, []);

  const handleDismiss = (id: string) => {
    setNotifications((prev) => prev.filter((n) => n.id !== id));
  };

  if (notifications.length === 0) return null;

  return (
    <div className="fixed top-28 sm:top-20 left-3 right-3 sm:left-auto sm:right-4 z-50 flex flex-col gap-2 max-w-sm w-auto pointer-events-none">
      {notifications.map((n) => {
        const isAdminAnnouncement = n.type === 'admin_announcement';
        const isVote = n.type === 'vote';

        return (
          <div
            key={n.id}
            className={`pointer-events-auto p-4 rounded-2xl shadow-2xl border backdrop-blur-md transition-all transform animate-in slide-in-from-top-4 duration-300 ${
              isAdminAnnouncement
                ? 'bg-slate-900/95 border-amber-500/60 shadow-amber-500/10'
                : isVote
                ? 'bg-slate-900/95 border-emerald-500/60 shadow-emerald-500/10'
                : 'bg-slate-900/95 border-slate-700 shadow-slate-950/40'
            }`}
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <div
                  className={`p-2 rounded-xl shrink-0 ${
                    isAdminAnnouncement
                      ? 'bg-amber-400 text-slate-950'
                      : isVote
                      ? 'bg-emerald-500 text-slate-950'
                      : 'bg-slate-800 text-amber-400'
                  }`}
                >
                  {isAdminAnnouncement ? (
                    <Megaphone className="w-4 h-4" />
                  ) : isVote ? (
                    <Vote className="w-4 h-4" />
                  ) : (
                    <BellRing className="w-4 h-4" />
                  )}
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-1.5 mb-0.5">
                    <span
                      className={`text-xs font-bold uppercase tracking-wider ${
                        isAdminAnnouncement
                          ? 'text-amber-400'
                          : isVote
                          ? 'text-emerald-400'
                          : 'text-slate-300'
                      }`}
                    >
                      {n.title}
                    </span>
                  </div>
                  <p className="text-xs text-slate-200 leading-snug line-clamp-3">
                    {n.message}
                  </p>
                  <span className="text-[10px] text-slate-400 mt-1 block font-mono">
                    {new Date(n.timestamp).toLocaleTimeString([], {
                      hour: '2-digit',
                      minute: '2-digit',
                      second: '2-digit',
                    })}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() => handleDismiss(n.id)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition shrink-0 min-h-11 min-w-11 sm:min-h-0 sm:min-w-0 flex items-center justify-center focus-visible:ring-2 focus-visible:ring-amber-400 focus-visible:outline-hidden"
                title="Cerrar notificación"
                aria-label="Cerrar notificación"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        );
      })}
    </div>
  );
};
