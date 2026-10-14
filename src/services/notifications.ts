/**
 * Push & In-App Notification Service for DanzaJuez Pro.
 * Provides Web Push Notifications, pleasant Web Audio chime,
 * and in-app visual alert banners for judges and administrators.
 */

export interface AppNotification {
  id: string;
  title: string;
  message: string;
  type: 'round' | 'admin_announcement' | 'vote';
  timestamp: string;
}

type NotificationListener = (notification: AppNotification) => void;

class NotificationService {
  private listeners: Set<NotificationListener> = new Set();
  private isAudioEnabled = true;

  public subscribe(listener: NotificationListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  public async requestPermission(): Promise<boolean> {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return false;
    }

    if (Notification.permission === 'granted') {
      return true;
    }

    if (Notification.permission !== 'denied') {
      const permission = await Notification.requestPermission();
      return permission === 'granted';
    }

    return false;
  }

  public getPermissionStatus(): NotificationPermission | 'unsupported' {
    if (typeof window === 'undefined' || !('Notification' in window)) {
      return 'unsupported';
    }
    return Notification.permission;
  }

  /**
   * Synthesizes a friendly 2-tone notification chime using Web Audio API
   * without needing external sound files or internet connection.
   */
  public playChime(): void {
    if (!this.isAudioEnabled || typeof window === 'undefined') return;

    try {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;

      const ctx = new AudioCtx();
      const now = ctx.currentTime;

      // Note 1: E5 (659.25 Hz)
      const osc1 = ctx.createOscillator();
      const gain1 = ctx.createGain();
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(659.25, now);
      gain1.gain.setValueAtTime(0.15, now);
      gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.3);
      osc1.connect(gain1);
      gain1.connect(ctx.destination);
      osc1.start(now);
      osc1.stop(now + 0.3);

      // Note 2: A5 (880.00 Hz)
      const osc2 = ctx.createOscillator();
      const gain2 = ctx.createGain();
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880.0, now + 0.12);
      gain2.gain.setValueAtTime(0.18, now + 0.12);
      gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.45);
      osc2.connect(gain2);
      gain2.connect(ctx.destination);
      osc2.start(now + 0.12);
      osc2.stop(now + 0.45);
    } catch {
      // Audio autoplay policy or unavailable
    }
  }

  /**
   * Sends both a browser Push Notification (if permitted) and an in-app visual alert
   */
  public notify(title: string, message: string, type: 'round' | 'admin_announcement' | 'vote' = 'admin_announcement'): void {
    const notification: AppNotification = {
      id: `notif-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      title,
      message,
      type,
      timestamp: new Date().toISOString(),
    };

    // Play chime
    this.playChime();

    // Trigger in-app listeners
    this.listeners.forEach((l) => l(notification));

    // Trigger Native Web Notification
    if (typeof window !== 'undefined' && 'Notification' in window && Notification.permission === 'granted') {
      try {
        new Notification(title, {
          body: message,
          icon: '/icon.svg',
          badge: '/icon.svg',
          tag: notification.id,
        });
      } catch (err) {
        console.warn('Native notification error:', err);
      }
    }
  }
}

export const notificationService = new NotificationService();
