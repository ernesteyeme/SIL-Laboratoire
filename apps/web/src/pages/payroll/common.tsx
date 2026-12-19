import type { ReactNode } from 'react';
import { Button } from '@/components/ui/Button';
import { Alert } from '@/components/ui/feedback';
import { Modal } from '@/components/ui/Modal';
import { cn } from '@/lib/utils';

/** « 1250.5000 » → « 1 250,5 » */
export const formatNumber = (v: string) => Number(v).toLocaleString('fr-FR', { maximumFractionDigits: 4 });
/** Montant sans devise (donnée une fois au-dessus du tableau) ; centimes affichés seulement s'il y en a. */
export const formatAmount = (v: string) => Number(v).toLocaleString('fr-FR', { minimumFractionDigits: Number.isInteger(Number(v)) ? 0 : 2, maximumFractionDigits: 2 });

export function FormModal(props: {
  open: boolean;
  title: string;
  description?: string;
  size?: 'md' | 'lg';
  submitLabel?: string;
  pending: boolean;
  error: string | null;
  onClose: () => void;
  onSubmit: () => void;
  children: ReactNode;
}) {
  return (
    <Modal
      open={props.open}
      onClose={props.onClose}
      title={props.title}
      description={props.description}
      size={props.size}
      footer={
        <>
          <Button variant="secondary" onClick={props.onClose}>
            Annuler
          </Button>
          <Button type="submit" form="payroll-form" loading={props.pending}>
            {props.submitLabel ?? 'Enregistrer'}
          </Button>
        </>
      }
    >
      <form
        id="payroll-form"
        noValidate
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          props.onSubmit();
        }}
      >
        {props.error && <Alert tone="error">{props.error}</Alert>}
        {props.children}
      </form>
    </Modal>
  );
}

export const Th = ({ children, right }: { children?: ReactNode; right?: boolean }) => (
  <th className={cn('whitespace-nowrap px-2 py-2 text-xs first:pl-4 last:pr-3 font-semibold text-slate-600', right ? 'text-right' : 'text-left')}>{children}</th>
);
export const Td = ({ children, right, className }: { children?: ReactNode; right?: boolean; className?: string }) => (
  <td className={cn('px-2 py-2 first:pl-4 last:pr-3', right && 'whitespace-nowrap text-right tabular-nums', className)}>{children}</td>
);

/** Clé d'idempotence (crypto.randomUUID n'existe pas hors HTTPS). */
export function newRequestKey(): string {
  if (typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 0x0f) | 0x40;
  b[8] = (b[8] & 0x3f) | 0x80;
  const h = [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}

export const CURRENCY_LABELS = { CDF: 'Franc congolais (CDF)', USD: 'Dollar américain (USD)' } as const;
export type PayrollCurrency = keyof typeof CURRENCY_LABELS;
export const toPayrollCurrency = (c?: string): PayrollCurrency => (c === 'USD' ? 'USD' : 'CDF');
export const currencyOptions = (Object.keys(CURRENCY_LABELS) as PayrollCurrency[]).map((c) => (
  <option key={c} value={c}>
    {CURRENCY_LABELS[c]}
  </option>
));
