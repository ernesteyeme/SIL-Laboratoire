import { ADMIN_LOCKED_MODULES, APP_MODULE_INFO, modulesForRoles, type AppModule, type Role } from '@lims/shared';
import { cn } from '@/lib/utils';

interface Props {
  roles: Role[];
  /** null = tous les modules permis par les rôles */
  value: string[] | null;
  onChange: (modules: AppModule[] | null) => void;
  error?: string;
}

/**
 * Modules visibles du compte : par défaut tous ceux de ses rôles ; l'administrateur peut n'en garder qu'une partie.
 * Le menu, le tableau de bord, les écrans et l'API respectent cette sélection.
 */
export function ModuleCheckboxes({ roles, value, onChange, error }: Props) {
  const allowed = modulesForRoles(roles);
  const restricted = value !== null;
  const locked = (m: AppModule) => roles.includes('ADMIN') && ADMIN_LOCKED_MODULES.includes(m);
  const selected = (m: AppModule) => !restricted || value.includes(m) || locked(m);
  const toggle = (m: AppModule) => {
    if (locked(m)) return;
    const current = restricted ? allowed.filter((x) => value.includes(x) || locked(x)) : allowed;
    onChange(current.includes(m) ? current.filter((x) => x !== m) : [...current, m]);
  };

  if (allowed.length === 0) return null;
  return (
    <fieldset className="space-y-2">
      <legend className="mb-1 text-sm font-medium text-slate-700">Modules visibles</legend>
      <div className="flex flex-wrap gap-4 text-sm">
        <label className="flex items-center gap-2">
          <input type="radio" className="accent-brand-700" checked={!restricted} onChange={() => onChange(null)} />
          Tous les modules de ses rôles
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" className="accent-brand-700" checked={restricted} onChange={() => onChange(allowed)} />
          Seulement les modules cochés
        </label>
      </div>
      <div className={cn('grid gap-2 sm:grid-cols-2', !restricted && 'opacity-60', error && 'rounded-md p-1 ring-1 ring-red-300')}>
        {allowed.map((m) => {
          const checked = selected(m);
          return (
            <label
              key={m}
              className={cn(
                'flex items-center gap-2 rounded-md border p-2 text-sm',
                restricted && !locked(m) ? 'cursor-pointer' : 'cursor-not-allowed',
                checked ? 'border-brand-600 bg-brand-50' : 'border-slate-200',
              )}
            >
              <input type="checkbox" className="accent-brand-700" checked={checked} disabled={!restricted || locked(m)} onChange={() => toggle(m)} />
              <span className="text-slate-800">{APP_MODULE_INFO[m].label}</span>
              {locked(m) && <span className="text-xs text-slate-500">(toujours pour un administrateur)</span>}
            </label>
          );
        })}
      </div>
      <p className="text-xs text-slate-500">
        Les modules proposés dépendent des rôles cochés. Le tableau de bord reste visible pour tous.
      </p>
      {error && <p className="text-xs text-red-600">{error}</p>}
    </fieldset>
  );
}
