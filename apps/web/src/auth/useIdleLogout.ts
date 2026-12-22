import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '@/lib/api';
import { DEADLINE_ENDED, DEADLINE_KEY, isDeadlinePassed, readDeadline, startDeadline } from './idleDeadline';

/** L'avertissement s'affiche pendant la dernière minute. */
const WARNING_MS = 60_000;
/** Écriture partagée entre onglets : une fois par seconde au plus. */
const WRITE_EVERY_MS = 1_000;
/** Signe d'activité envoyé au serveur : une fois par minute au plus. */
const PING_EVERY_MS = 60_000;

interface Options {
  enabled: boolean;
  timeoutMs: number;
  /** Délai écoulé sans activité dans aucun onglet. */
  onIdle: () => void;
  /** Session fermée depuis un autre onglet. */
  onEndedElsewhere: () => void;
}

/**
 * Ferme la session après `timeoutMs` sans clavier, souris ni écran tactile.
 * Les actualisations automatiques (notifications, listes) ne comptent pas comme une activité.
 */
export function useIdleLogout({ enabled, timeoutMs, onIdle, onEndedElsewhere }: Options) {
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const lastWrite = useRef(0);
  const lastPing = useRef(0);

  const stayConnected = useCallback(() => {
    const now = Date.now();
    lastWrite.current = now;
    startDeadline(timeoutMs);
    setSecondsLeft(null);
    if (now - lastPing.current >= PING_EVERY_MS) {
      lastPing.current = now;
      void api<void>('/auth/activity', { method: 'POST', skipRefresh: true }).catch(() => {
        lastPing.current = 0; // Réseau coupé : nouvel essai à la prochaine activité.
      });
    }
  }, [timeoutMs]);

  useEffect(() => {
    if (!enabled) {
      setSecondsLeft(null);
      return;
    }
    let ended = false;
    let pointer: { x: number; y: number } | null = null;
    lastPing.current = Date.now(); // La session vient d'être ouverte ou rafraîchie.
    if (readDeadline() === null) startDeadline(timeoutMs);

    const check = (): boolean => {
      if (ended) return true;
      // Vérifié avant de compter une activité : au réveil d'un poste en veille, bouger la souris ne prolonge rien.
      if (isDeadlinePassed()) {
        ended = true;
        onIdle();
        return true;
      }
      const left = Math.min(readDeadline() ?? Infinity, Date.now() + timeoutMs) - Date.now();
      setSecondsLeft(left <= WARNING_MS ? Math.max(1, Math.ceil(left / 1000)) : null);
      return false;
    };

    const onActivity = () => {
      if (Date.now() - lastWrite.current < WRITE_EVERY_MS || check()) return;
      stayConnected();
    };
    // Le navigateur émet un déplacement fictif quand l'écran change sous le pointeur : seul un vrai mouvement compte.
    const onPointerMove = (e: PointerEvent) => {
      const moved = pointer !== null && (pointer.x !== e.screenX || pointer.y !== e.screenY);
      pointer = { x: e.screenX, y: e.screenY };
      if (moved) onActivity();
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key !== DEADLINE_KEY || ended) return;
      if (e.newValue === DEADLINE_ENDED) {
        ended = true;
        onEndedElsewhere();
      } else {
        check();
      }
    };
    const onVisible = () => void check();

    const passive = { capture: true, passive: true } as const;
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((name) => window.addEventListener(name, onActivity, passive));
    window.addEventListener('pointermove', onPointerMove, passive);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisible);
    const timer = window.setInterval(check, 1_000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, onActivity, passive));
      window.removeEventListener('pointermove', onPointerMove, passive);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisible);
      window.clearInterval(timer);
    };
  }, [enabled, timeoutMs, onIdle, onEndedElsewhere, stayConnected]);

  return { secondsLeft: enabled ? secondsLeft : null, stayConnected };
}
