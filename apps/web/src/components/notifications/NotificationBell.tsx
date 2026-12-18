import { Bell, BellRing, CheckCheck, TestTubes } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import type { SectionNotificationDto } from '@lims/shared';
import { useMarkNotificationsRead, useNotifications } from '@/features/notifications';
import { cn, formatDateTime } from '@/lib/utils';

/** Courte alerte sonore (deux bips, trois pour une urgence) ; ignorée si le navigateur la bloque. */
function beep(urgent: boolean) {
  try {
    const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    const count = urgent ? 3 : 2;
    for (let i = 0; i < count; i++) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = urgent ? 1046 : 880;
      gain.gain.setValueAtTime(0.12, ctx.currentTime + i * 0.25);
      gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + i * 0.25 + 0.18);
      osc.connect(gain).connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.25);
      osc.stop(ctx.currentTime + i * 0.25 + 0.2);
    }
    setTimeout(() => void ctx.close(), 1500);
  } catch {
    // Pas de son possible : la cloche et le compteur suffisent.
  }
}

/**
 * Cloche des notifications du service (techniciens et biologistes) : compteur des non lues,
 * liste déroulante, son et notification du navigateur à l'arrivée d'un nouvel échantillon.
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
    beep(fresh.some((n) => n.urgent));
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
  const openItem = (n: SectionNotificationDto) => {
    if (!n.read) markRead.mutate([n.id]);
    setOpen(false);
    if (n.link) navigate(n.link);
  };

  return (
    <div className="relative" ref={panel}>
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
        <div className="absolute right-0 z-40 mt-2 w-96 max-w-[calc(100vw-2rem)] overflow-hidden rounded-lg border border-slate-200 bg-white shadow-lg">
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
