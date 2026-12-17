import { useQuery } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { labLogoQuery, settingsQuery } from '@/features/settings';

const BRAND = '#115e59';

/**
 * En-tête commun des documents A4 imprimés (même présentation que le bon de résultats PDF) :
 * logo à gauche, nom du laboratoire en majuscules, sigle et coordonnées centrés.
 */
export function useLabPrintHeader(): { ready: boolean; error: unknown; header: ReactNode } {
  const settings = useQuery(settingsQuery);
  const s = settings.data;
  const logo = useQuery(labLogoQuery(!!s?.hasLogo));
  // Un logo illisible ou indisponible ne bloque pas l'impression.
  const logoSettled = !s?.hasLogo || !logo.isLoading;

  const lines = s
    ? [
        [s.city, s.country].filter(Boolean).join(', '),
        [s.phone ? `Tél : ${s.phone}` : null, s.email ? `E-mail : ${s.email}` : null].filter(Boolean).join(' · '),
        s.address ? `Adresse : ${s.address}` : null,
        s.accreditationNumber ? `Accréditation ${s.accreditationNumber}${s.accreditationBody ? ` (${s.accreditationBody})` : ''}` : null,
      ].filter((l): l is string => !!l)
    : [];
  const showLogo = !!s?.hasLogo && !!logo.data;

  const header = s ? (
    <div className="relative flex items-center justify-center" style={{ minHeight: showLogo ? '25mm' : undefined }}>
      {showLogo && <img src={logo.data} alt="" className="absolute left-0 top-0 object-contain" style={{ width: '25mm', height: '25mm' }} />}
      <div className="text-center" style={{ padding: showLogo ? '0 28mm' : undefined }}>
        <p className="font-bold uppercase leading-tight" style={{ color: BRAND, fontSize: '15pt' }}>
          {s.name}
        </p>
        {s.shortName && (
          <p className="font-bold" style={{ color: BRAND, fontSize: '12pt' }}>
            {s.shortName}
          </p>
        )}
        {lines.map((l) => (
          <p key={l} style={{ color: '#4b5563', fontSize: '8.5pt' }}>
            {l}
          </p>
        ))}
      </div>
    </div>
  ) : null;

  return { ready: !!s && logoSettled, error: settings.error, header };
}

/** Titre centré, souligné, avec la date d'édition à droite (comme « RÉSULTATS D'ANALYSES »). */
export function PrintTitle({ title, date, subtitle }: { title: string; date: string; subtitle?: ReactNode }) {
  return (
    <div className="mt-4 border-b-2 border-black pb-1">
      <div className="relative">
        <p className="text-center font-bold" style={{ fontSize: '13pt' }}>
          {title}
        </p>
        <p className="absolute right-0 top-0.5" style={{ color: '#4b5563', fontSize: '9pt' }}>
          {date}
        </p>
      </div>
      {subtitle}
    </div>
  );
}
