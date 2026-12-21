import { convertCents, type PaymentMethod } from '@lims/shared';

export interface TenderInput {
  /** Montant remis, en centimes de la devise remise */
  tenderedCents: number;
  currency: string;
  baseCurrency: string;
  /** Taux du jour « CDF pour 1 USD » (obligatoire si devise remise ≠ devise de base) */
  cdfPerUsd: string | null;
  /** Reste à payer, en centimes de devise de base */
  balanceCents: number;
  method: PaymentMethod;
}

export type TenderResult =
  | {
      ok: true;
      /** Montant remis converti en devise de base */
      convertedCents: number;
      /** Montant imputé sur la facture, en devise de base */
      appliedCents: number;
      /** Monnaie rendue, dans la devise remise (`currency`) */
      changeCents: number;
    }
  | { ok: false; rule: 'RATE_REQUIRED' | 'AMOUNT_EXCEEDS_BALANCE' | 'ALREADY_PAID'; convertedCents?: number };

/**
 * Reste dû exprimé dans la devise remise : plus petit montant qui, converti en devise de base, couvre le reste dû.
 */
export function dueInCurrency(balanceCents: number, currency: string, baseCurrency: string, cdfPerUsd: string | null): number {
  if (currency === baseCurrency) return balanceCents;
  let c = convertCents(balanceCents, baseCurrency, currency, cdfPerUsd!);
  while (convertCents(c, currency, baseCurrency, cdfPerUsd!) < balanceCents) c++;
  return c;
}

/**
 * Règlement d'un montant remis :
 *  - conversion en devise de base au taux du jour si nécessaire (arrondi au centime) ;
 *  - en espèces, l'excédent est rendu dans la devise remise (dollars rendus en dollars, francs en francs) ;
 *  - par carte, mobile money ou virement, aucun excédent n'est admis (pas de monnaie à rendre).
 */
export function settleTender(t: TenderInput): TenderResult {
  if (t.balanceCents <= 0) return { ok: false, rule: 'ALREADY_PAID' };
  if (t.currency !== t.baseCurrency && !t.cdfPerUsd) return { ok: false, rule: 'RATE_REQUIRED' };
  const convertedCents = t.currency === t.baseCurrency ? t.tenderedCents : convertCents(t.tenderedCents, t.currency, t.baseCurrency, t.cdfPerUsd!);
  const due = dueInCurrency(t.balanceCents, t.currency, t.baseCurrency, t.cdfPerUsd);
  if (t.tenderedCents < due) {
    return { ok: true, convertedCents, appliedCents: Math.min(convertedCents, t.balanceCents), changeCents: 0 };
  }
  if (t.tenderedCents > due && t.method !== 'CASH') return { ok: false, rule: 'AMOUNT_EXCEEDS_BALANCE', convertedCents };
  return { ok: true, convertedCents, appliedCents: t.balanceCents, changeCents: t.tenderedCents - due };
}
