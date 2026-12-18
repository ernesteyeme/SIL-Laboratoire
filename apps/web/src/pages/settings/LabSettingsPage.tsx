import { zodResolver } from '@hookform/resolvers/zod';
import { useQuery } from '@tanstack/react-query';
import { Save } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import {
  DRC_PROVINCES,
  formatPatientCode,
  labSettingsSchema,
  PATIENT_CODE_RESET_LABELS,
  PATIENT_CODE_RESETS,
  patientCodePatternError,
  todayIso,
  type LabSettingsDto,
  type LabSettingsInput,
  type PatientCodeReset,
} from '@lims/shared';
import { Button } from '@/components/ui/Button';
import { SelectField, TextAreaField, TextField } from '@/components/ui/Field';
import { Alert, LoadingBlock } from '@/components/ui/feedback';
import { Card, PageHeader } from '@/components/ui/PageHeader';
import { settingsQuery, useUpdateSettings } from '@/features/settings';
import { applyApiFieldErrors, errorMessage, formatDateTime } from '@/lib/utils';
import { LabLogoCard } from './LabLogoCard';

const FIELDS = [
  'name',
  'shortName',
  'address',
  'city',
  'country',
  'phone',
  'email',
  'accreditationNumber',
  'accreditationBody',
  'directorName',
  'reportFooter',
  'currency',
  'timezone',
  'requirePaymentBeforeCollection',
  'secondaryCurrencyEnabled',
  'patientCodePattern',
  'patientCodeReset',
  'professionOptions',
  'samplingPlaceOptions',
  'patientCategoryOptions',
  'healthZoneOptions',
] as const;

function toFormValues(s: LabSettingsDto): LabSettingsInput {
  return {
    name: s.name,
    shortName: s.shortName ?? '',
    address: s.address ?? '',
    city: s.city ?? '',
    country: s.country ?? '',
    phone: s.phone ?? '',
    email: s.email ?? '',
    accreditationNumber: s.accreditationNumber ?? '',
    accreditationBody: s.accreditationBody ?? '',
    directorName: s.directorName ?? '',
    reportFooter: s.reportFooter ?? '',
    currency: s.currency,
    timezone: s.timezone,
    requirePaymentBeforeCollection: s.requirePaymentBeforeCollection,
    secondaryCurrencyEnabled: s.secondaryCurrencyEnabled,
    patientCodePattern: s.patientCodePattern,
    patientCodeReset: s.patientCodeReset,
    professionOptions: s.professionOptions,
    samplingPlaceOptions: s.samplingPlaceOptions,
    patientCategoryOptions: s.patientCategoryOptions,
    healthZoneOptions: s.healthZoneOptions as Record<string, string[]>,
  };
}

/** Aperçu du code produit par le format saisi (numéros 1 et 2, date du jour). */
function codeExamples(pattern: string, reset: PatientCodeReset): string | null {
  if (patientCodePatternError(pattern, reset)) return null;
  const [year, month, day] = todayIso().split('-');
  const date = { year, month, day };
  return `${formatPatientCode(pattern, 1, date)}, ${formatPatientCode(pattern, 2, date)}…`;
}

export function LabSettingsPage() {
  const { data, isLoading, isError, error } = useQuery(settingsQuery);
  const save = useUpdateSettings();
  const [notice, setNotice] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  const {
    register,
    handleSubmit,
    reset,
    watch,
    setError,
    control,
    formState: { errors, isDirty },
  } = useForm<LabSettingsInput>({ resolver: zodResolver(labSettingsSchema) });

  useEffect(() => {
    if (data) reset(toFormValues(data));
  }, [data, reset]);

  if (isLoading) return <LoadingBlock />;
  if (isError || !data) return <Alert tone="error">{errorMessage(error)}</Alert>;

  const onSubmit = handleSubmit(async (values) => {
    setNotice(null);
    setFormError(null);
    try {
      const saved = await save.mutateAsync(values);
      reset(toFormValues(saved));
      setNotice('Paramètres enregistrés.');
    } catch (err) {
      if (!applyApiFieldErrors(err, setError, FIELDS)) setFormError(errorMessage(err));
    }
  });

  return (
    <div className="mx-auto max-w-4xl">
      <PageHeader
        title="Paramètres du laboratoire"
        description={`Ces informations figurent sur les résultats d’analyses et les factures. Dernière modification : ${formatDateTime(data.updatedAt)}.`}
      />
      <div className="mb-6">
        <LabLogoCard settings={data} />
      </div>
      <form onSubmit={onSubmit} noValidate className="space-y-6">
        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Identité</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Raison sociale" required error={errors.name?.message} containerClassName="sm:col-span-2" {...register('name')} />
            <TextField label="Nom court / sigle" error={errors.shortName?.message} {...register('shortName')} />
            <TextField label="Biologiste responsable" error={errors.directorName?.message} {...register('directorName')} />
            <TextField label="Adresse" error={errors.address?.message} containerClassName="sm:col-span-2" {...register('address')} />
            <TextField label="Ville" error={errors.city?.message} {...register('city')} />
            <TextField label="Pays" error={errors.country?.message} {...register('country')} />
            <TextField label="Téléphone" type="tel" error={errors.phone?.message} {...register('phone')} />
            <TextField label="E-mail" type="email" error={errors.email?.message} {...register('email')} />
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Accréditation</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="N° d’accréditation" error={errors.accreditationNumber?.message} {...register('accreditationNumber')} />
            <TextField label="Organisme accréditeur" error={errors.accreditationBody?.message} {...register('accreditationBody')} />
            <TextAreaField
              label="Pied de page des comptes rendus"
              error={errors.reportFooter?.message}
              containerClassName="sm:col-span-2"
              {...register('reportFooter')}
            />
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Régionalisation</h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField label="Devise (ISO 4217)" required maxLength={3} hint="Ex. CDF, USD. Changer la devise ne convertit pas les tarifs existants du catalogue." error={errors.currency?.message} {...register('currency')} />
            <TextField label="Fuseau horaire (IANA)" required hint="Ex. Africa/Kinshasa, Africa/Lubumbashi" error={errors.timezone?.message} {...register('timezone')} />
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">Listes de la fiche patient</h2>
          <p className="mb-4 text-sm text-slate-500">
            Valeurs proposées dans les menus déroulants de la fiche patient (une valeur par ligne). L’état civil est une liste fixe.
          </p>
          <div className="grid gap-4 md:grid-cols-3">
            {(
              [
                ['professionOptions', 'Professions'],
                ['samplingPlaceOptions', 'Lieux de prélèvement'],
                ['patientCategoryOptions', 'Catégories / types de patient'],
              ] as const
            ).map(([name, label]) => (
              <Controller
                key={name}
                control={control}
                name={name}
                render={({ field }) => (
                  <TextAreaField
                    label={label}
                    rows={9}
                    error={(errors[name] as { message?: string } | undefined)?.message}
                    value={(field.value ?? []).join('\n')}
                    onChange={(e) => field.onChange(e.target.value.split('\n'))}
                    onBlur={field.onBlur}
                  />
                )}
              />
            ))}
          </div>
        </Card>

        <Card className="p-6">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">Zones de santé</h2>
          <p className="mb-4 text-sm text-slate-500">
            Zones de santé proposées dans la fiche patient après le choix de la province (une zone par ligne). Seules les provinces
            renseignées proposent une liste.
          </p>
          <Controller
            control={control}
            name="healthZoneOptions"
            render={({ field }) => (
              <HealthZonesEditor value={(field.value ?? {}) as Record<string, string[]>} onChange={field.onChange} error={(errors.healthZoneOptions as { message?: string } | undefined)?.message} />
            )}
          />
        </Card>

        {formError && <Alert tone="error">{formError}</Alert>}
        <Card className="p-6">
          <h2 className="mb-4 text-sm font-semibold uppercase tracking-wide text-slate-500">Accueil et caisse</h2>
          <label className="flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-brand-700" {...register('requirePaymentBeforeCollection')} />
            <span>
              <span className="font-medium text-slate-800">Exiger le paiement avant le prélèvement</span>
              <span className="block text-slate-500">
                La part patient doit être entièrement réglée pour enregistrer un prélèvement. Les demandes urgentes en sont dispensées.
              </span>
            </span>
          </label>
          <label className="mt-4 flex items-start gap-3 text-sm">
            <input type="checkbox" className="mt-0.5 size-4 accent-brand-700" {...register('secondaryCurrencyEnabled')} />
            <span>
              <span className="font-medium text-slate-800">Caisse bi-devise CDF / USD</span>
              <span className="block text-slate-500">
                Les tarifs restent dans la devise de base ; l’autre devise est acceptée à la caisse au taux du jour, saisi par un
                administrateur ou le comptable. Les fonds et comptages de caisse sont tenus séparément pour chaque devise.
              </span>
              {errors.secondaryCurrencyEnabled?.message && <span className="block text-red-700">{errors.secondaryCurrencyEnabled.message}</span>}
            </span>
          </label>
        </Card>

        <Card className="p-6">
          <h2 className="mb-1 text-sm font-semibold uppercase tracking-wide text-slate-500">Code patient automatique</h2>
          <p className="mb-4 text-sm text-slate-500">
            Texte libre (lettres sans accent, chiffres, - / _ .) et balises : <code>{'{AAAA}'}</code> année, <code>{'{AA}'}</code> année sur 2 chiffres,{' '}
            <code>{'{MM}'}</code> mois, <code>{'{JJ}'}</code> jour, <code>{'{NNNNNN}'}</code> numéro d’ordre (3 à 10 N, obligatoire). Exemples :{' '}
            <code>PAT-{'{NNNNNN}'}</code>, <code>KIN/{'{AAAA}'}/{'{NNNNN}'}</code>, <code>{'{AA}{MM}'}-{'{NNNN}'}</code>.
          </p>
          <div className="grid gap-4 sm:grid-cols-2">
            <TextField
              label="Format du code"
              required
              maxLength={40}
              className="font-mono uppercase"
              error={errors.patientCodePattern?.message}
              hint={(() => {
                const ex = codeExamples(watch('patientCodePattern') ?? '', (watch('patientCodeReset') ?? 'NEVER') as PatientCodeReset);
                return ex ? `Aperçu : ${ex}` : undefined;
              })()}
              {...register('patientCodePattern')}
            />
            <SelectField label="Remise à zéro du numéro" error={errors.patientCodeReset?.message} {...register('patientCodeReset')}>
              {PATIENT_CODE_RESETS.map((r) => (
                <option key={r} value={r}>
                  {PATIENT_CODE_RESET_LABELS[r]}
                </option>
              ))}
            </SelectField>
          </div>
          <p className="mt-3 text-sm text-slate-600">
            Prochain code attribué : <span className="font-mono font-semibold text-slate-900">{data.nextPatientCode}</span>. Les dossiers existants gardent leur code ;
            un code déjà utilisé n’est jamais réattribué.
          </p>
        </Card>

        <div className="flex items-center justify-end gap-4">
          {notice && !isDirty && <p className="text-sm text-emerald-700" role="status">{notice}</p>}
          <Button type="submit" icon={Save} loading={save.isPending} disabled={!isDirty}>
            Enregistrer
          </Button>
        </div>
      </form>
    </div>
  );
}

/** Zones de santé par province : choix de la province, puis une zone par ligne. */
function HealthZonesEditor({ value, onChange, error }: { value: Record<string, string[]>; onChange: (v: Record<string, string[]>) => void; error?: string }) {
  const [province, setProvince] = useState<string>(() => DRC_PROVINCES.find((p) => value[p]?.length) ?? 'Kinshasa');
  const count = (p: string) => (value[p] ?? []).filter((z) => z.trim() !== '').length;
  return (
    <div className="grid gap-4 md:grid-cols-[18rem_1fr]">
      <SelectField label="Province" value={province} onChange={(e) => setProvince(e.target.value)}>
        {DRC_PROVINCES.map((p) => (
          <option key={p} value={p}>
            {p}
            {count(p) > 0 ? ` (${count(p)})` : ''}
          </option>
        ))}
      </SelectField>
      <TextAreaField
        label={`Zones de santé — ${province}`}
        rows={10}
        error={error}
        hint={`${count(province)} zone(s) · provinces renseignées : ${DRC_PROVINCES.filter((p) => count(p) > 0).length} / ${DRC_PROVINCES.length}`}
        value={(value[province] ?? []).join('\n')}
        onChange={(e) => onChange({ ...value, [province]: e.target.value.split('\n') })}
      />
    </div>
  );
}
