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
  type InputHTMLAttributes,
  type KeyboardEvent,
  type ReactNode,
  type SelectHTMLAttributes,
} from 'react';
import { createPortal, flushSync } from 'react-dom';
import { ChevronDown } from 'lucide-react';
import { highlight, suggest } from '@/lib/suggestions';
import { cn } from '@/lib/utils';
import { FieldShell } from './FieldShell';

type Props = {
  label: string;
  error?: string;
  hint?: ReactNode;
  containerClassName?: string;
  /** Sans libellé visible (cellule de tableau) : le libellé reste lu par les lecteurs d'écran. */
  compact?: boolean;
  /** Attributs du champ de saisie, par exemple pour la navigation au clavier d'une grille. */
  inputProps?: InputHTMLAttributes<HTMLInputElement> & { [data: `data-${string}`]: unknown };
} & SelectHTMLAttributes<HTMLSelectElement>;

interface Opt {
  value: string;
  label: string;
  disabled: boolean;
  /** Précision affichée sous le libellé, ignorée par la recherche (attribut data-detail de l'<option>). */
  detail?: string;
}

/** Nombre de choix à partir duquel le clavier tactile s'ouvre : en dessous, toucher un choix suffit. */
const TOUCH_KEYBOARD_FROM = 8;

const nativeValue = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!;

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
    if (!isValidElement<{ value?: string | number; disabled?: boolean; 'data-detail'?: string; children?: ReactNode }>(child)) return;
    if (child.type === 'option') {
      const label = textOf(child.props.children);
      out.push({ value: child.props.value !== undefined ? String(child.props.value) : label, label, disabled: !!child.props.disabled, detail: child.props['data-detail'] });
    } else {
      collectOptions(child.props.children, out);
    }
  });
  return out;
}

/**
 * Liste déroulante avec recherche : on tape quelques lettres et les choix sont suggérés, les plus proches d'abord
 * (sans tenir compte des accents ni de l'ordre des mots),
 * flèches haut/bas pour se déplacer, Entrée pour choisir, Échap pour fermer.
 *
 * S'utilise comme un <select> (mêmes enfants <option>, compatible avec `register` de react-hook-form et
 * avec un usage contrôlé value/onChange) : un <select> masqué porte la valeur et reçoit l'événement change.
 */
export const SearchSelectField = forwardRef<HTMLSelectElement, Props>(function SearchSelectField(
  { label, error, hint, containerClassName, className, id, required, children, disabled, compact, inputProps, ...rest },
  ref,
) {
  const autoId = useId();
  const fieldId = id ?? autoId;
  const listId = `${fieldId}-list`;
  const selectRef = useRef<HTMLSelectElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLUListElement | null>(null);
  const mouse = useRef<{ x: number; y: number } | null>(null);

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
  const filtered = useMemo(
    () => (query.trim() ? suggest(options.filter((o) => o.value !== ''), query) : options),
    [options, query],
  );

  // Dernière version des gestionnaires : après un choix, l'écran parent a déjà enregistré la nouvelle valeur.
  const latestInputProps = useRef(inputProps);
  useLayoutEffect(() => {
    latestInputProps.current = inputProps;
  });

  const attachSelect = (el: HTMLSelectElement | null) => {
    selectRef.current = el;
    if (el && !Object.prototype.hasOwnProperty.call(el, 'value')) {
      // react-hook-form écrit directement dans le <select> (setValue, reset) : le texte affiché doit suivre.
      Object.defineProperty(el, 'value', {
        configurable: true,
        get: () => nativeValue.get!.call(el) as string,
        set: (v: string) => {
          nativeValue.set!.call(el, v);
          setCurrent(el.value);
        },
      });
      // Et place le curseur sur le champ visible quand la valeur est refusée.
      el.focus = () => inputRef.current?.focus();
    }
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  };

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
    mouse.current = null;
    setOpen(true);
  };

  const choose = (value: string) => {
    const el = selectRef.current;
    if (el) {
      // Affecte la valeur au <select> masqué puis déclenche « change » : react-hook-form et onChange la reçoivent.
      nativeValue.set!.call(el, value);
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
      let next = active + step;
      while (filtered[next]?.disabled) next += step;
      if (filtered[next]) setActive(next);
      return;
    }
    if (e.key === 'Enter') {
      // Le choix est fait ; l'événement continue : Entrée passe ensuite au champ suivant du formulaire.
      if (open && filtered[active] && !filtered[active].disabled) flushSync(() => choose(filtered[active].value));
      // Choix indisponible : le texte est sélectionné, la saisie suivante le remplace.
      else if (open && filtered[active]?.disabled) inputRef.current?.select();
      latestInputProps.current?.onKeyDown?.(e);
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
      if (query.trim() && filtered.length === 1 && !filtered[0].disabled) choose(filtered[0].value);
      else {
        setOpen(false);
        setQuery('');
      }
    }
  };

  const control = (
    <>
      <div className={cn('relative', compact && containerClassName)}>
        <input
          {...inputProps}
          ref={inputRef}
          id={fieldId}
          type="text"
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && filtered[active] ? `${listId}-${active}` : undefined}
          aria-invalid={!!error}
          aria-describedby={compact ? undefined : error ? `${fieldId}-error` : hint ? `${fieldId}-hint` : undefined}
          aria-label={compact ? label : undefined}
          autoComplete="off"
          inputMode={options.length < TOUCH_KEYBOARD_FROM ? 'none' : undefined}
          disabled={disabled}
          placeholder={open ? selectedLabel || 'Tapez pour rechercher…' : placeholder}
          title={compact && !open ? selectedLabel || undefined : undefined}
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
            'block w-full rounded-md border bg-white text-sm text-slate-900 placeholder:text-slate-400 shadow-xs text-ellipsis',
            compact ? 'h-9 pl-2 pr-7' : 'h-10 pl-3 pr-8',
            'focus:outline-none focus:ring-2 focus:ring-brand-600/30 focus:border-brand-600 disabled:bg-slate-100 disabled:text-slate-500',
            error ? 'border-red-400 focus:border-red-500 focus:ring-red-500/20' : 'border-slate-300',
            className,
          )}
        />
        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2 text-slate-400" aria-hidden />
        <select
          ref={attachSelect}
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
            onMouseDown={(e) => e.preventDefault()} // barre de défilement : le champ garde le focus
            className="fixed z-[1000] max-h-60 overflow-auto rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg"
            style={{
              left: rect.left,
              minWidth: rect.width,
              maxWidth: Math.max(rect.width, Math.min(448, window.innerWidth - rect.left - 8)),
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
                  aria-disabled={o.disabled || undefined}
                  // mousedown : le choix est pris avant que le champ ne perde le focus
                  onMouseDown={(e) => {
                    e.preventDefault();
                    if (!o.disabled) choose(o.value);
                  }}
                  // Seul un vrai mouvement compte : une liste qui s'ouvre sous le pointeur ne change pas le choix proposé.
                  onMouseMove={(e) => {
                    const last = mouse.current;
                    mouse.current = { x: e.screenX, y: e.screenY };
                    if (last && (last.x !== e.screenX || last.y !== e.screenY) && !o.disabled) setActive(i);
                  }}
                  className={cn(
                    'px-3 py-1.5',
                    o.disabled ? 'cursor-not-allowed text-slate-400' : 'cursor-pointer',
                    i === active && 'bg-brand-50',
                    o.value === current && 'font-semibold text-brand-800',
                    o.value === '' && 'text-slate-500',
                  )}
                >
                  {query.trim()
                    ? highlight(o.label, query).map((part, k) =>
                        part.match ? (
                          <mark key={k} className="bg-transparent font-semibold text-brand-800 underline underline-offset-2">
                            {part.text}
                          </mark>
                        ) : (
                          part.text
                        ),
                      )
                    : o.label}
                  {o.detail && <span className="block text-xs font-normal text-slate-500">{o.detail}</span>}
                </li>
              ))
            )}
          </ul>,
          // Dans une fenêtre modale (<dialog>), une liste placée dans <body> resterait cachée derrière elle.
          inputRef.current?.closest('dialog') ?? document.body,
        )}
    </>
  );

  if (compact) return control;
  return (
    <FieldShell id={fieldId} label={label} error={error} hint={hint} required={required} className={containerClassName}>
      {control}
    </FieldShell>
  );
});
