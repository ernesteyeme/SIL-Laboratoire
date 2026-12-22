import { isValidIsoDate } from './clinical';
import type { Sex } from './enums';
import { isNotDetectedInput, NOT_DETECTED_LABEL, parseNumericInput } from './results';

/**
 * Fiches complémentaires renseignées par le service qui réalise l'examen : informations des bons du LNRS
 * que SmartLIS ne possède pas déjà. Cette définition sert à l'écran, au contrôle côté serveur et à l'export Excel.
 *  - VL  : bon d'examen pour la charge virale (LNRS-F-049, version 05, octobre 2023) ;
 *  - EID : bon d'examen pour la PCR-DNA (LNRS-F-086, version 05, octobre 2023).
 */
export const COMPLEMENTARY_FORM_KINDS = ['VL', 'EID'] as const;
export type ComplementaryFormKind = (typeof COMPLEMENTARY_FORM_KINDS)[number];
export const COMPLEMENTARY_FORM_LABELS: Record<ComplementaryFormKind, string> = {
  VL: 'Charge virale (bon LNRS-F-049)',
  EID: 'PCR-DNA (bon LNRS-F-086)',
};

export type ComplementaryFormValue = string | number | string[];
export type ComplementaryFormData = Record<string, ComplementaryFormValue>;

export interface ComplementaryFormField {
  key: string;
  label: string;
  type: 'choice' | 'multi' | 'date' | 'datetime' | 'text' | 'number' | 'copies';
  options?: { value: string; label: string }[];
  /** Cases à cocher : valeurs qui excluent toutes les autres (« Rien », « Inconnu »). */
  exclusive?: string[];
  min?: number;
  max?: number;
  decimals?: boolean;
  maxLength?: number;
  hint?: string;
  /** Champ qui peut rester vide sans que la fiche soit « à compléter ». */
  optional?: boolean;
  showIf?: (d: ComplementaryFormData, sex: Sex) => boolean;
}

export interface ComplementaryFormGroup {
  title: string;
  fields: ComplementaryFormField[];
}

const same = (labels: string[]) => labels.map((label) => ({ value: label, label }));
const line = (n: 1 | 2, regimens: string[]) => regimens.map((r) => ({ value: `L${n} ${r}`, label: `${n === 1 ? '1re' : '2e'} ligne — ${r}` }));
const OTHER = 'AUTRE';
const other = { value: OTHER, label: 'Autre, à préciser' };
const YES_NO = [{ value: 'OUI', label: 'Oui' }, { value: 'NON', label: 'Non' }];
const YES_NO_UNKNOWN = [...YES_NO, { value: 'INCONNU', label: 'Inconnu' }];
const is = (key: string, value: string) => (d: ComplementaryFormData) => d[key] === value;
const notMale = (_: ComplementaryFormData, sex: Sex) => sex !== 'MALE';

const SHARED_REQUEST: ComplementaryFormField = { key: 'partenaire', label: 'Partenaire d’appui', type: 'text', maxLength: 100 };
const COLLECTOR: ComplementaryFormField = { key: 'preleveur', label: 'Nom du préleveur', type: 'text', maxLength: 100, optional: true };
const RETURNED: ComplementaryFormField = {
  key: 'dateRendu',
  label: 'Date de rendu du résultat au demandeur',
  type: 'date',
  optional: true,
  hint: 'À remplir après la validation.',
};

export const COMPLEMENTARY_FORMS: Record<ComplementaryFormKind, ComplementaryFormGroup[]> = {
  VL: [
    { title: 'Structure de soins', fields: [SHARED_REQUEST] },
    {
      title: 'Traitement antirétroviral',
      fields: [
        { key: 'dateDebutArv', label: 'Date du début ARV', type: 'date' },
        {
          key: 'regime',
          label: 'Régime ARV en cours',
          type: 'choice',
          options: [
            ...line(1, ['TDF/3TC/DTG', 'TDF/3TC/EFV 400 mg', 'TDF/3TC/EFV', 'ABC/3TC+DTG', 'ABC/3TC+LPV/r', 'AZT/3TC+LPV/r']),
            ...line(2, ['AZT/3TC+ATV/r', 'AZT/3TC+DTG', 'AZT/3TC+LPV/r']),
            other,
          ],
        },
        { key: 'regimeAutre', label: 'Autre régime', type: 'text', maxLength: 100, showIf: is('regime', OTHER) },
        { key: 'changementRegime', label: 'A déjà changé de régime ?', type: 'choice', options: YES_NO },
        { key: 'motifChangement', label: 'Motif du changement', type: 'text', maxLength: 200, showIf: is('changementRegime', 'OUI') },
        { key: 'dateChangement', label: 'Date du changement', type: 'date', showIf: is('changementRegime', 'OUI') },
      ],
    },
    {
      title: 'Demande de charge virale',
      fields: [
        {
          key: 'motif',
          label: 'Motif de la demande',
          type: 'choice',
          options: [
            { value: 'CV_6_MOIS', label: '1re CV à 6 mois' },
            { value: 'CV_12_MOIS', label: 'CV à 12 mois de TARV' },
            { value: 'ROUTINE', label: 'Contrôle de routine (CV en suivi)' },
            { value: 'ECHEC', label: 'Suspicion d’échec thérapeutique' },
            { value: 'APRES_CONSEIL', label: 'CV après conseil d’adhérence' },
            other,
          ],
        },
        { key: 'motifAutre', label: 'Autre motif', type: 'text', maxLength: 200, showIf: is('motif', OTHER) },
        { key: 'numeroCv', label: 'Charge virale n°', type: 'number', min: 1, max: 99, optional: true },
        { key: 'derniereCv', label: 'Dernière charge virale (copies/mL)', type: 'copies', optional: true, hint: 'Ex. : 1000, <40 ou Non détecté' },
        { key: 'dateDerniereCv', label: 'Date de la dernière charge virale', type: 'date', optional: true },
      ],
    },
    {
      title: 'Femme',
      fields: [
        { key: 'allaitante', label: 'Allaitante ?', type: 'choice', options: YES_NO, showIf: notMale },
        { key: 'enceinte', label: 'Enceinte ?', type: 'choice', options: YES_NO, showIf: notMale },
        { key: 'trimestre', label: 'Trimestre', type: 'choice', options: same(['1', '2', '3']), showIf: (d, sex) => notMale(d, sex) && d.enceinte === 'OUI' },
      ],
    },
    {
      title: 'Échantillon',
      fields: [
        COLLECTOR,
        { key: 'temperature', label: 'Plasma : température de conservation (°C)', type: 'number', min: -200, max: 60, decimals: true, optional: true },
        { key: 'dureeConservation', label: 'Plasma : durée de conservation', type: 'number', min: 0, max: 999, optional: true },
        {
          key: 'uniteDuree',
          label: 'Unité de durée',
          type: 'choice',
          options: [{ value: 'JOURS', label: 'Jours' }, { value: 'HEURES', label: 'Heures' }],
          showIf: (d) => d.dureeConservation !== undefined && d.dureeConservation !== '',
        },
        { key: 'departLabo', label: 'Départ au labo Biomol (date et heure)', type: 'datetime' },
      ],
    },
    { title: 'Rendu', fields: [RETURNED] },
  ],
  EID: [
    { title: 'Structure de soins', fields: [SHARED_REQUEST] },
    {
      title: 'Mère',
      fields: [
        { key: 'mereCode', label: 'Code patient de la mère', type: 'text', maxLength: 50 },
        { key: 'mereTelephone', label: 'Téléphone de la mère', type: 'text', maxLength: 30, optional: true },
        { key: 'mereNaissance', label: 'Date de naissance de la mère', type: 'date' },
        {
          key: 'mereArv',
          label: 'ARV donnés à la maman',
          type: 'multi',
          options: [
            { value: 'RIEN', label: 'Rien' },
            { value: 'GROSSESSE', label: 'Débutés durant la grossesse' },
            { value: 'AVANT', label: 'Débutés avant la grossesse' },
            { value: 'ACCOUCHEMENT', label: 'Débutés pendant l’accouchement' },
            { value: 'INCONNU', label: 'Inconnu' },
          ],
          exclusive: ['RIEN', 'INCONNU'],
        },
        {
          key: 'mereRegime',
          label: 'Régime de traitement en cours',
          type: 'choice',
          options: [...line(1, ['TDF/3TC/DTG', 'TDF/3TC/EFV 400 mg', 'ABC/3TC+DTG']), ...line(2, ['AZT/3TC+ATV/r', 'AZT/3TC+DTG', 'AZT/3TC+LPV/r']), other],
          showIf: (d) => !(Array.isArray(d.mereArv) && d.mereArv.includes('RIEN')),
        },
        { key: 'mereRegimeAutre', label: 'Autre régime', type: 'text', maxLength: 100, showIf: (d) => d.mereRegime === OTHER && !(Array.isArray(d.mereArv) && d.mereArv.includes('RIEN')) },
        { key: 'mereCv', label: 'Charge virale de la mère (copies/mL)', type: 'copies', optional: true, hint: 'Ex. : 1000, <40 ou Non détecté' },
        { key: 'mereCd4', label: 'CD4 de la mère (/mm³)', type: 'number', min: 0, max: 9999, optional: true },
      ],
    },
    {
      title: 'Enfant',
      fields: [
        {
          key: 'enfantNaissanceRecu',
          label: 'Bébé a reçu à la naissance',
          type: 'multi',
          options: [{ value: 'RIEN', label: 'Rien' }, { value: 'NVP', label: 'NVP' }, { value: 'INCONNU', label: 'Inconnu' }],
          exclusive: ['RIEN', 'INCONNU'],
        },
        { key: 'enfantTraitement', label: 'Bébé reçoit-il le traitement ?', type: 'choice', options: YES_NO_UNKNOWN },
        { key: 'enfantTraitementPrecision', label: 'Traitement, à préciser', type: 'text', maxLength: 100, showIf: is('enfantTraitement', 'OUI') },
        { key: 'arretAllaitement', label: 'A arrêté l’allaitement maternel ?', type: 'choice', options: YES_NO_UNKNOWN },
        { key: 'ageArret', label: 'Âge à l’arrêt (mois)', type: 'number', min: 0, max: 60, decimals: true, showIf: is('arretAllaitement', 'OUI') },
        {
          key: 'allaitement',
          label: 'Choix d’allaitement',
          type: 'choice',
          options: [
            { value: 'SEUL', label: 'Allaitement seul' },
            { value: 'SUBSTITUT', label: 'Substitut de lait' },
            { value: 'MIXTE', label: 'Mixte' },
            { value: OTHER, label: 'Autre' },
          ],
        },
        {
          key: 'cotrimoxazole',
          label: 'Cotrimoxazole donné au bébé ?',
          type: 'choice',
          options: [
            { value: 'NON', label: 'Non' },
            { value: 'CHAQUE_JOUR', label: 'Oui, prend CTX chaque jour' },
            { value: 'COMMENCE', label: 'Commence CTX aujourd’hui' },
          ],
        },
      ],
    },
    {
      title: 'Échantillon',
      fields: [
        {
          key: 'raison',
          label: 'Raison de la PCR',
          type: 'choice',
          options: [
            { value: 'EXPOSE_4_6_SEM', label: '1er test pour bébé exposé (4 à 6 semaines)' },
            { value: 'EXPOSE_PLUS_6_SEM', label: '1er test pour bébé exposé (plus de 6 semaines)' },
            { value: 'TEST_9_MOIS', label: 'Test à 9 mois' },
            { value: 'TEST_PLUS_9_MOIS', label: 'Test à plus de 9 mois' },
            { value: 'BEBE_MALADE', label: '1er test pour bébé malade' },
            { value: 'REPETER_PROBLEME', label: 'Répéter car problème avec le 1er test' },
            { value: 'REPETER_CONFIRMER', label: 'Répéter pour confirmer le 1er résultat' },
            { value: 'REPETER_ARRET', label: 'Répéter après arrêt de l’allaitement (6 semaines au moins)' },
            other,
          ],
        },
        { key: 'raisonAutre', label: 'Autre raison', type: 'text', maxLength: 200, showIf: is('raison', OTHER) },
        COLLECTOR,
        { key: 'preleveurTelephone', label: 'Téléphone du préleveur', type: 'text', maxLength: 30, optional: true },
      ],
    },
    {
      title: 'Laboratoire',
      fields: [
        { key: 'teste', label: 'Échantillon testé ?', type: 'choice', options: YES_NO },
        {
          key: 'raisonNonTeste',
          label: 'Si non, quelle raison ?',
          type: 'choice',
          options: [
            { value: 'TECHNIQUE', label: 'Problème technique' },
            { value: 'NUMEROTATION', label: 'Mauvaise numérotation' },
            { value: 'INSUFFISANT', label: 'Échantillon insuffisant' },
            { value: 'DEGRADE', label: 'Échantillon dégradé ou caillot' },
            { value: 'EMPAQUETAGE', label: 'Mauvais empaquetage' },
            { value: 'NON_CONFORME', label: 'Échantillon non conforme' },
            other,
          ],
          showIf: is('teste', 'NON'),
        },
        { key: 'raisonNonTesteAutre', label: 'Autre raison (non testé)', type: 'text', maxLength: 200, showIf: (d) => d.teste === 'NON' && d.raisonNonTeste === OTHER },
        RETURNED,
      ],
    },
  ],
};

export const complementaryFormFields = (kind: ComplementaryFormKind): ComplementaryFormField[] => COMPLEMENTARY_FORMS[kind].flatMap((g) => g.fields);

const isEmpty = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '') || (Array.isArray(v) && v.length === 0);

export const isFieldShown = (f: ComplementaryFormField, data: ComplementaryFormData, sex: Sex): boolean => !f.showIf || f.showIf(data, sex);

/** Champs affichés et attendus, encore vides. */
export function missingFormFields(kind: ComplementaryFormKind, data: ComplementaryFormData, sex: Sex): ComplementaryFormField[] {
  return complementaryFormFields(kind).filter((f) => !f.optional && isFieldShown(f, data, sex) && isEmpty(data[f.key]));
}

export type ComplementaryFormStatus = 'EMPTY' | 'INCOMPLETE' | 'COMPLETE';
export const COMPLEMENTARY_FORM_STATUS_LABELS: Record<ComplementaryFormStatus, string> = { EMPTY: 'Non renseignée', INCOMPLETE: 'À compléter', COMPLETE: 'Complète' };

export function complementaryFormStatus(kind: ComplementaryFormKind, data: ComplementaryFormData, sex: Sex): ComplementaryFormStatus {
  if (Object.values(data).every(isEmpty)) return 'EMPTY';
  return missingFormFields(kind, data, sex).length > 0 ? 'INCOMPLETE' : 'COMPLETE';
}

/**
 * Contrôle et nettoyage d'une saisie : champs vides ou sans objet (question masquée) retirés, nombres convertis.
 * @param today date du jour au laboratoire (AAAA-MM-JJ) : aucune date de la fiche n'est dans le futur
 */
export function checkComplementaryForm(
  kind: ComplementaryFormKind,
  input: Record<string, unknown>,
  sex: Sex,
  today: string,
): { data: ComplementaryFormData; errors: { path: string; message: string }[] } {
  const fields = complementaryFormFields(kind);
  const errors: { path: string; message: string }[] = [];
  const data: ComplementaryFormData = {};
  for (const key of Object.keys(input)) {
    if (!fields.some((f) => f.key === key)) errors.push({ path: key, message: 'Champ inconnu.' });
  }
  // Dans l'ordre du formulaire : une question qui dépend d'une autre est évaluée sur les réponses déjà contrôlées.
  for (const f of fields) {
    const raw = input[f.key];
    if (isEmpty(raw) || !isFieldShown(f, data, sex)) continue;
    const fail = (message: string) => errors.push({ path: f.key, message });
    if (f.type === 'multi') {
      const known = new Set(f.options!.map((o) => o.value));
      if (!Array.isArray(raw) || !raw.every((v) => typeof v === 'string' && known.has(v))) fail('Choix invalide.');
      else {
        const values = f.options!.map((o) => o.value).filter((v) => raw.includes(v));
        if (values.length > 1 && values.some((v) => f.exclusive?.includes(v))) fail('« Rien » et « Inconnu » ne se combinent pas avec un autre choix.');
        else data[f.key] = values;
      }
      continue;
    }
    if (typeof raw !== 'string' && typeof raw !== 'number') {
      fail('Valeur invalide.');
      continue;
    }
    const text = String(raw).trim();
    if (f.type === 'choice') {
      if (f.options!.some((o) => o.value === text)) data[f.key] = text;
      else fail('Choix invalide.');
    } else if (f.type === 'number') {
      const n = Number(text.replace(',', '.'));
      if (!Number.isFinite(n) || (!f.decimals && !Number.isInteger(n))) fail(f.decimals ? 'Nombre attendu.' : 'Nombre entier attendu.');
      else if ((f.min !== undefined && n < f.min) || (f.max !== undefined && n > f.max)) fail(`Valeur entre ${f.min} et ${f.max}.`);
      else data[f.key] = n;
    } else if (f.type === 'copies') {
      const parsed = parseNumericInput(text);
      if (isNotDetectedInput(text)) data[f.key] = NOT_DETECTED_LABEL;
      else if (!parsed || parsed.value < 0) fail('Nombre attendu (ex. 1000 ou <40) ou « Non détecté ».');
      else data[f.key] = `${parsed.qualifier ?? ''}${parsed.value}`;
    } else if (f.type === 'date' || f.type === 'datetime') {
      const m = f.type === 'date' ? /^(\d{4}-\d{2}-\d{2})$/.exec(text) : /^(\d{4}-\d{2}-\d{2})T([01]\d|2[0-3]):[0-5]\d$/.exec(text);
      if (!m || !isValidIsoDate(m[1]!)) fail('Date invalide.');
      else if (m[1]! < '1900-01-01') fail('Date invalide.');
      else if (m[1]! > today) fail('La date ne peut pas être dans le futur.');
      else data[f.key] = text;
    } else if (text.length > (f.maxLength ?? 200)) fail(`${f.maxLength ?? 200} caractères au plus.`);
    else data[f.key] = text;
  }
  return { data, errors };
}

/** Valeur lisible d'un champ (export Excel, consultation). */
export function formatFormValue(f: ComplementaryFormField, value: ComplementaryFormValue | undefined): string | number | null {
  if (isEmpty(value)) return null;
  const label = (v: string) => f.options?.find((o) => o.value === v)?.label ?? v;
  if (Array.isArray(value)) return value.map(label).join(', ');
  if (typeof value === 'number') return value;
  if (f.type === 'choice') return label(value!);
  if (f.type === 'date' || f.type === 'datetime') {
    const [day, time] = value!.split('T');
    return `${day!.split('-').reverse().join('/')}${time ? ` ${time}` : ''}`;
  }
  return value!;
}

export interface ComplementaryFormDto {
  kind: ComplementaryFormKind;
  sex: Sex;
  data: ComplementaryFormData;
  /** Informations du bon déjà connues de SmartLIS (non modifiables ici) */
  known: { label: string; value: string | null }[];
  /** Incrémentée à chaque enregistrement ; 0 : jamais renseignée */
  revision: number;
  updatedBy: string | null;
  updatedAt: string | null;
}
