/**
 * Heure limite de la session, partagée entre les onglets : l'activité dans un onglet maintient les autres.
 * Seule une heure est enregistrée dans localStorage, jamais un jeton.
 */
export const DEADLINE_KEY = 'smartlis.session.limite';

/** Valeur écrite quand la session est fermée : les autres onglets se ferment aussi. */
export const DEADLINE_ENDED = '0';

/** Copie en mémoire, utilisée si localStorage est indisponible. */
let memory: number | null = null;

function write(value: string): void {
  try {
    localStorage.setItem(DEADLINE_KEY, value);
  } catch {
    // Stockage indisponible : la copie en mémoire suffit pour cet onglet.
  }
}

export function readDeadline(): number | null {
  try {
    const raw = localStorage.getItem(DEADLINE_KEY);
    const value = raw === null ? NaN : Number(raw);
    if (Number.isFinite(value)) return value;
  } catch {
    // Voir write().
  }
  return memory;
}

export function startDeadline(timeoutMs: number): void {
  memory = Date.now() + timeoutMs;
  write(String(memory));
}

export function endDeadline(): void {
  memory = null;
  write(DEADLINE_ENDED);
}

export function isDeadlinePassed(): boolean {
  const deadline = readDeadline();
  return deadline !== null && Date.now() >= deadline;
}
