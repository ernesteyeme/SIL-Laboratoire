import {
  Children,
  forwardRef,
  isValidElement,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { cn } from '@/lib/utils';
import { FieldShell } from './Field';

type Props = { label: string; error?: string; hint?: ReactNode; containerClassName?: string } & SelectHTMLAttributes<HTMLSelectElement>;

interface Opt {
  value: string;
  label: string;
}

/** Texte d'une option (<option>{a} {b}</option>). */
function textOf(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return '';
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isValidElement<{ children?: ReactNode }>(node)) return textOf(node.props.children);
  return '';
}

/** Options déclarées comme enfants <option>, y compris dans des fragments ou des listes. */
function collectOptions(children: ReactNode, out: Opt[] = []): Opt[] {
  Children.forEach(children, (child) => {
    if (!isValidElement<{ value?: string | number; children?: ReactNode }>(child)) return;
    if (child.type === 'option') {
      const label = textOf(child.props.children);
      out.push({ value: child.props.value !== undefined ? String(child.props.value) : label, label });
    } else {
      collectOptions(child.props.children, out);
    }
  });
  return out;
}

/** Comparaison sans accents ni majuscules : « equateur » trouve « Équateur ». */
const normalize = (s: string) =>
  s
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '')
    .toLowerCase();

/**
 * Liste déroulante avec recherche : on tape quelques lettres pour filtrer les choix (sans tenir compte des accents),
 * flèches haut/bas pour se déplacer, Entrée pour choisir, Échap pour fermer.
 *
 * S'utilise exactement comme SelectField (mêmes enfants <option>, compatible avec `register` de react-hook-form et
 * avec un usage contrôlé value/onChange) : un <select> masqué porte la valeur et reçoit l'événement change.
 */
export const SearchSelectField = forwardRef<HTMLSelectElement, Props>(function SearchSelectField(
  { label, error, hint, containerClassName, className, id, required, children, disabled, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const listId = `${fieldId}-list`;
  const selectRef = useRef<HTMLSelectElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);

  const options = useMemo(() => collectOptions(children), [children]);
  const [current, setCurrent] = useState<string>(String(rest.value ?? rest.defaultValue ?? ''));
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [rect, setRect] = useState<{ left: number; top: number; width: number; flip: boolean } | null>(null);

  // La valeur peut être changée de l'extérieur (reset / setValue de react-hook-form, valeur contrôlée).
  useEffect(() => {
    const v = selectRef.current?.value ?? '';
    if (v !== current) setCurrent(v);
  });

  const placeholder = options.find((o) => o.value === '')?.label ?? '';
  const selectedLabel = options.find((o) => o.value === current && o.value !== '')?.label ?? '';
  const filtered = useMemo(() => {
    const q = normalize(query.trim());
    if (!q) return options;
    return options.filter((o) => o.value !== '' && normalize(o.label).includes(q));
  }, [options, query]);

  const place = () => {
    const r = inputRef.current?.getBoundingClientRect();
    if (!r) return;
    const below = window.innerHeight - r.bottom;
    setRect({ left: r.left, top: r.bottom, width: r.width, flip: below < 260 && r.top > below });
  };

  useLayoutEffect(() => {
    if (!open) return;
    place();
    const onMove = () => place();
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open]);

  const openList = () => {
    if (disabled) return;
    const i = options.findIndex((o) => o.value === current);
    setActive(i >= 0 ? i : 0);
    setQuery('');
    setOpen(true);
  };

  const choose = (value: string) => {
    const el = selectRef.current;
    if (el) {
      // Affecte la valeur au <select> masqué puis déclenche « change » : react-hook-form et onChange la reçoivent.
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set?.call(el, value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }
    setCurrent(value);
    setOpen(false);
    setQuery('');
  };

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      const step = e.key === 'ArrowDown' ? 1 : -1;
      setActive((a) => Math.min(Math.max(a + step, 0), Math.max(filtered.length - 1, 0)));
      return;
    }
    if (e.key === 'Enter') {
      // Le choix est fait ; l'événement continue : Entrée passe ensuite au champ suivant du formulaire.
      if (open && filtered[active]) choose(filtered[active].value);
      return;
    }
    if (e.key === 'Escape' && open) {
      e.preventDefault();
      e.stopPropagation(); // ne ferme pas la fenêtre du formulaire
      setOpen(false);
      setQuery('');
      return;
    }
    if (e.key === 'Tab' && open) {
      if (query.trim() && filtered.length === 1) choose(filtered[0].value);
      else {
        setOpen(false);
        setQuery('');
      }
    }
  };

  return (
    <FieldShell id={fieldId} label={label} error={error} hint={hint} required={required} className={containerClassName}>
      <div className="relative">
        <input
          ref={inputRef}
          id={fieldId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && filtered[active] ? `${listId}-${active}` : undefined}
          aria-invalid={!!error}
          aria-describedby={error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined}
          autoComplete="off"
          disabled={disabled}
          placeholder={open ? 'Tapez pour rechercher…' : placeholder}
          value={open ? query : selectedLabel}
          onFocus={openList}
          onClick={() => !open && openList()}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
            if (!open) setOpen(true);
          }}
          onBlur={() => {
            setOpen(false);
            setQuery('');
          }}
          onKeyDown={onKeyDown}
          className={cn(
            'block h-10 w-full rounded-md border bg-white pl-3 pr-8 text-sm text-slate-900 placeholder:text-slate-400 shadow-xs',
            'focus:outline-none focus:ring-2 focus:ring-brand-600/30 focus:border-brand-600 disabled:bg-slate-100 disabled:text-slate-500',
            error ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : 'border-slate-300',
            className,
          )}
        />
        <ChevronDown className="pointer-events-none absolute right-2.5 top-3 size-4 text-slate-400" aria-hidden />
        <select
          ref={(el) => {
            selectRef.current = el;
            if (typeof ref === 'function') ref(el);
            else if (ref) ref.current = el;
          }}
          id={`${fieldId}-native`}
          tabIndex={-1}
          aria-hidden
          disabled={disabled}
          className="hidden"
          {...rest}
        >
          {children}
        </select>
      </div>
      {open &&
        rect &&
        createPortal(
          <ul
            ref={listRef}
            id={listId}
            role="listbox"
            className="fixed z-[1000] max-h-60 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg"
            style={{
              left: rect.left,
              width: rect.width,
              ...(rect.flip ? { bottom: window.innerHeight - (inputRef.current?.getBoundingClientRect().top ?? 0) + 4 } : { top: rect.top + 4 }),
            }}
          >
            {filtered.length === 0 ? (
              <li className="px-3 py-2 text-slate-500">Aucun résultat pour « {query} »</li>
            ) : (
              filtered.map((o, i) => (
                <li
                  key={`${o.value}-${i}`}
                  id={`${listId}-${i}`}
                  data-index={i}
                  role="option"
                  aria-selected={o.value === current}
                  // mousedown : le choix est pris avant que le champ ne perde le focus
                  onMouseDown={(e) => {
                    e.preventDefault();
                    choose(o.value);
                  }}
                  onMouseEnter={() => setActive(i)}
                  className={cn(
                    'cursor-pointer px-3 py-1.5',
                    i === active && 'bg-brand-50',
                    o.value === current && 'font-semibold text-brand-800',
                    o.value === '' && 'text-slate-500',
                  )}
                >
                  {o.label}
                </li>
              ))
            )}
          </ul>,
          document.body,
        )}
    </FieldShell>
  );
});
