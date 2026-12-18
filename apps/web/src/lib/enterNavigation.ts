import type { KeyboardEvent } from 'react';

/** Champs que la touche Entrée parcourt (dans l'ordre d'affichage : ligne par ligne, de gauche à droite). */
const FIELD_SELECTOR = 'input, select, textarea';
const SKIPPED_TYPES = new Set(['hidden', 'button', 'submit', 'reset', 'file', 'image']);

function isNavigable(el: Element): el is HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement {
  if (!(el instanceof HTMLInputElement || el instanceof HTMLSelectElement || el instanceof HTMLTextAreaElement)) return false;
  if (el.disabled || el.closest('[data-enter-skip]')) return false;
  if ((el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) && el.readOnly) return false;
  if (el instanceof HTMLInputElement && SKIPPED_TYPES.has(el.type)) return false;
  return el.getClientRects().length > 0; // visible
}

/**
 * Saisie au clavier : Entrée passe au champ suivant, comme Tab (ordre d'affichage du formulaire : ligne par ligne,
 * de gauche à droite). Après le dernier champ, Entrée place le curseur sur le bouton d'enregistrement : une seconde
 * pression enregistre. Dans une zone de texte, Maj+Entrée ajoute une ligne.
 *
 * À brancher sur `onKeyDown` d'un `<form>` : `<form onKeyDown={enterToNextField} …>`.
 */
export function enterToNextField(e: KeyboardEvent<HTMLElement>): void {
  if (e.key !== 'Enter' || e.ctrlKey || e.altKey || e.metaKey || e.nativeEvent.isComposing) return;
  const target = e.target as Element;
  if (!isNavigable(target)) return; // boutons, liens : comportement normal
  if (target instanceof HTMLTextAreaElement && e.shiftKey) return; // nouvelle ligne
  e.preventDefault();

  const container = e.currentTarget;
  const fields = Array.from(container.querySelectorAll(FIELD_SELECTOR)).filter(isNavigable);
  const next = fields[fields.indexOf(target) + 1];
  if (next) {
    next.focus();
    if (next instanceof HTMLInputElement && ['text', 'tel', 'email', 'number', 'search'].includes(next.type)) next.select();
    return;
  }
  // Dernier champ : bouton d'enregistrement du formulaire (dans le formulaire ou relié par l'attribut form=).
  const form = container instanceof HTMLFormElement ? container : container.closest('form');
  const submit =
    container.querySelector<HTMLButtonElement>('button[type="submit"]') ??
    (form?.id ? document.querySelector<HTMLButtonElement>(`button[type="submit"][form="${CSS.escape(form.id)}"]`) : null);
  submit?.focus();
}
