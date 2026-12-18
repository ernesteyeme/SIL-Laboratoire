import { Bell, BellRing, CheckCheck, TestTubes } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SectionNotificationDto } from '@lims/shared';
import { useMarkNotificationsRead, useNotifications } from '@/features/notifications';
import { cn, formatDateTime } from '@/lib/utils';

/** Intervalle entre deux séries de bips de secours. */
const BEEP_EVERY_MS = 2500;

let audio: AudioContext | null = null;
/** Contexte audio partagé ; le navigateur le garde « suspendu » tant que personne n'a cliqué ou tapé sur la page. */
function audioContext(): AudioContext | null {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    audio ??= new Ctx();
    return audio;
  } catch {
    return null;
  }
}

/** Une série de bips (deux, trois plus aigus pour une urgence) ; sans effet si le son est bloqué. */
function beep(urgent: boolean) {
  const ctx = audioContext();
  if (!ctx || ctx.state !== 'running') return;
  const count = urgent ? 3 : 2;
  for (let i = 0; i < count; i++) {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    const t = ctx.currentTime + i * 0.25;
    osc.frequency.value = urgent ? 1046 : 880;
    gain.gain.setValueAtTime(0.15, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.2);
  }
}

/** Sonnerie jouée en boucle tant qu'un échantillon attend sa réception (bips générés en secours). */
const ALARM_URL = '/sons/alarme-echantillon.wav';

/**
 * Sonnerie en continu tant que `active` : le fichier d'alarme en boucle (ou, s'il ne se charge pas, une série de bips
 * toutes les 2,5 s). Renvoie `blocked` quand le navigateur empêche le son (page rechargée sans clic) : le premier clic
 * ou la première touche le débloque.
 */
function useContinuousBeep(active: boolean, urgent: boolean): boolean {
  const [blocked, setBlocked] = useState(false);
  const alarm = useRef<HTMLAudioElement | null>(null);
  const fileFailed = useRef(false);
  const activeRef = useRef(active);
  activeRef.current = active;

  const playAlarm = useCallback(() => {
    const a = alarm.current;
    if (!a || fileFailed.current) return;
    void a
      .play()
      .then(() => setBlocked(false))
      .catch((e: unknown) => {
        if (e instanceof DOMException && e.name === 'NotAllowedError') setBlocked(true);
      });
  }, []);

  useEffect(() => {
    const a = new Audio(ALARM_URL);
    a.loop = true;
    a.preload = 'auto';
    a.onerror = () => {
      fileFailed.current = true;
    };
    alarm.current = a;
    const unlock = () => {
      const ctx = audioContext();
      if (ctx && ctx.state !== 'running') void ctx.resume().then(() => setBlocked(false));
      if (activeRef.current && a.paused) playAlarm();
    };
    window.addEventListener('pointerdown', unlock, true);
    window.addEventListener('keydown', unlock, true);
    return () => {
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
      a.pause();
      alarm.current = null;
    };
  }, [playAlarm]);

  useEffect(() => {
    const a = alarm.current;
    if (!active) {
      if (a) {
        a.pause();
        a.currentTime = 0;
      }
      setBlocked(false);
      return;
    }
    playAlarm();
    // Secours : bips générés si le fichier d'alarme n'a pas pu être chargé.
    const timer = window.setInterval(() => {
      if (!fileFailed.current) return;
      const ctx = audioContext();
      if (ctx && ctx.state !== 'running') void ctx.resume().catch(() => undefined);
      setBlocked(!!ctx && ctx.state !== 'running');
      beep(urgent);
    }, BEEP_EVERY_MS);
    return () => window.clearInterval(timer);
  }, [active, urgent, playAlarm]);

  return blocked;
}

/**
 * Cloche des notifications du service (techniciens et biologistes) : compteur des non lues,
 * liste déroulante, notification du navigateur à l'arrivée d'un nouvel échantillon, et sonnerie en continu
 * tant qu'un échantillon envoyé au service n'a pas été réceptionné.
 */
export function NotificationBell() {
  const { data } = useNotifications(true);
  const markRead = useMarkNotificationsRead();
  const navigate = useNavigate();
  const [open, setOpen] = useState(false);
  const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>(typeof Notification === 'undefined' ? 'unsupported' : Notification.permission);
  const seen = useRef<Set<string> | null>(null);
  const panel = useRef<HTMLDivElement>(null);

  // Nouvelles notifications depuis le dernier passage : son + notification du navigateur (pas au premier chargement).
  useEffect(() => {
    if (!data) return;
    const unread = data.items.filter((n) => !n.read);
    if (seen.current === null) {
      seen.current = new Set(data.items.map((n) => n.id));
      return;
    }
    const fresh = unread.filter((n) => !seen.current!.has(n.id));
    data.items.forEach((n) => seen.current!.add(n.id));
    if (fresh.length === 0) return;
    if (permission === 'granted') {
      for (const n of fresh.slice(0, 3)) {
        const shown = new Notification(n.title, { body: n.body ?? undefined, tag: n.id, requireInteraction: n.urgent });
        shown.onclick = () => {
          window.focus();
          if (n.link) navigate(n.link);
          shown.close();
        };
      }
    }
  }, [data, permission, navigate]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (panel.current && !panel.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const unread = data?.unread ?? 0;
  const awaiting = data?.awaitingReception ?? 0;
  // Le bip continue tant qu'un échantillon envoyé au service n'est pas réceptionné (ou rejeté).
  const soundBlocked = useContinuousBeep(awaiting > 0, (data?.awaitingUrgent ?? 0) > 0);
  const openItem = (n: SectionNotificationDto) => {
    if (!n.read) markRead.mutate([n.id]);
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="relative flex items-center gap-2" ref={panel}>
      {awaiting > 0 && (
        <button
          type="button"
          onClick={() => navigate('/echantillons')}
          className="flex animate-pulse items-center gap-1.5 rounded-md bg-red-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
          title="Le bip s’arrête quand l’échantillon est réceptionné (ou rejeté) dans Échantillons"
        >
          <TestTubes className="size-4" aria-hidden />
          {awaiting} échantillon{awaiting > 1 ? 's' : ''} à réceptionner
          {soundBlocked && <span className="font-normal">· cliquez pour activer le son</span>}
        </button>
      )}
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className={cn('relative rounded-md p-2 hover:bg-slate-100', unread > 0 ? 'text-brand-700' : 'text-slate-500 hover:text-slate-700')}
        title="Notifications du service"
        aria-label={unread > 0 ? `${unread} notification${unread > 1 ? 's' : ''} non lue${unread > 1 ? 's' : ''}` : 'Notifications du service'}
        aria-expanded={open}
      >
        {unread > 0 ? <BellRing className="size-5" /> : <Bell className="size-5" />}
        {unread > 0 && (
          <span className="absolute -right-0.5 -top-0.5 min-w-5 rounded-full bg-red-600 px-1 text-center text-[11px] font-bold leading-5 text-white">
            {unread > 99 ? '99+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div className="absolute right-0 top-full z-40 mt-2 w-96 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
          <div className="flex items-center justify-between border-b border-slate-200 px-4 py-2.5">
            <p className="text-sm font-semibold text-slate-900">Notifications du service</p>
            {unread > 0 && (
              <button type="button" className="flex items-center gap-1 text-xs font-medium text-brand-700 hover:underline" onClick={() => markRead.mutate(undefined)}>
                <CheckCheck className="size-3.5" aria-hidden /> Tout marquer comme lu
              </button>
            )}
          </div>
          {permission === 'default' && (
            <button
              type="button"
              className="block w-full border-b border-slate-100 bg-brand-50 px-4 py-2 text-left text-xs text-brand-800 hover:bg-brand-100"
              onClick={async () => setPermission(await Notification.requestPermission())}
            >
              Activer les alertes du navigateur, même quand l’onglet est en arrière-plan
            </button>
          )}
          <ul className="max-h-[28rem] divide-y divide-slate-100 overflow-y-auto">
            {(data?.items ?? []).length === 0 && <li className="px-4 py-6 text-center text-sm text-slate-500">Aucune notification ces 7 derniers jours.</li>}
            {(data?.items ?? []).map((n) => (
              <li key={n.id}>
                <button type="button" onClick={() => openItem(n)} className={cn('flex w-full gap-3 px-4 py-3 text-left hover:bg-slate-50', !n.read && 'bg-brand-50/40')}>
                  <TestTubes className={cn('mt-0.5 size-4 shrink-0', n.urgent ? 'text-red-600' : 'text-slate-400')} aria-hidden />
                  <span className="min-w-0 flex-1">
                    <span className={cn('block text-sm', n.read ? 'text-slate-700' : 'font-semibold text-slate-900', n.urgent && 'text-red-700')}>{n.title}</span>
                    {n.body && <span className="block truncate text-xs text-slate-500">{n.body}</span>}
                    <span className="block text-[11px] text-slate-400">
                      {n.section.name} · {formatDateTime(n.createdAt)}
                    </span>
                  </span>
                  {n.awaitingReception && <span className="shrink-0 self-start rounded bg-red-100 px-1.5 py-0.5 text-[11px] font-semibold text-red-700">À réceptionner</span>}
                  {!n.read && <span className="mt-1.5 size-2 shrink-0 rounded-full bg-brand-600" aria-label="non lue" />}
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
