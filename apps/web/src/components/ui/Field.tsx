import { forwardRef, useId, type InputHTMLAttributes, type ReactNode, type TextareaHTMLAttributes } from 'react';
import { cn } from '@/lib/utils';
import { FieldShell } from './FieldShell';

export { FieldShell };

const CONTROL =
  'block w-full rounded-md border bg-white px-3 text-sm text-slate-900 placeholder:text-slate-400 shadow-xs ' +
  'focus:outline-none focus:ring-2 focus:ring-brand-600/30 focus:border-brand-600 disabled:bg-slate-100 disabled:text-slate-500';

const controlClass = (error?: string) =>
  cn(CONTROL, error ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : 'border-slate-300');

type Common = { label: string; error?: string; hint?: ReactNode; containerClassName?: string };

export const TextField = forwardRef<HTMLInputElement, Common & InputHTMLAttributes<HTMLInputElement>>(function TextField(
  { label, error, hint, containerClassName, className, id, required, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  return (
    <FieldShell id={fieldId} label={label} error={error} hint={hint} required={required} className={containerClassName}>
      <input
        ref={ref}
        id={fieldId}
        aria-invalid={!!error}
        aria-describedby={error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined}
        className={cn(controlClass(error), 'h-10', className)}
        {...rest}
      />
    </FieldShell>
  );
});

/** Toutes les listes déroulantes de l'application proposent la recherche avec suggestions. */
export { SearchSelectField as SelectField } from './SearchSelectField';

export const TextAreaField = forwardRef<HTMLTextAreaElement, Common & TextareaHTMLAttributes<HTMLTextAreaElement>>(
  function TextAreaField({ label, error, hint, containerClassName, className, id, required, ...rest }, ref) {
    const autoId = useId();
    const fieldId = id ?? autoId;
    return (
      <FieldShell id={fieldId} label={label} error={error} hint={hint} required={required} className={containerClassName}>
        <textarea
          ref={ref}
          id={fieldId}
          aria-invalid={!!error}
          className={cn(controlClass(error), 'min-h-24 py-2', className)}
          {...rest}
        />
      </FieldShell>
    );
  },
);
