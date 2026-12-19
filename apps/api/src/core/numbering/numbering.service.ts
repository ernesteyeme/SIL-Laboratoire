import { Injectable } from '@nestjs/common';
import { formatPatientCode, patientCodePeriod, type PatientCodeReset } from '@lims/shared';
import type { Db } from '../prisma/prisma.service';

export type CounterKey = 'PATIENT' | 'ORDER' | 'SAMPLE' | 'INVOICE' | 'RECEIPT' | 'CASH_SESSION' | 'REPORT' | 'QUALITY_ISSUE' | 'PRESCRIBER_PAYOUT' | 'CASH_OPERATION' | 'PAYROLL_AGENT' | 'PAYROLL_SLIP' | 'PAYROLL_ADVANCE' | `JRN_${string}`;

/** Date « civile » dans le fuseau du laboratoire (les compteurs repartent à 1 chaque année / chaque jour local). */
export function labPeriods(date: Date, timeZone: string): { year: string; yymmdd: string; isoDate: string } {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? '';
  const year = get('year');
  return { year, yymmdd: `${year.slice(2)}${get('month')}${get('day')}`, isoDate: `${year}-${get('month')}-${get('day')}` };
}

/**
 * Numérotation séquentielle SANS TROU (exigence comptable pour les factures et reçus).
 * L'incrément se fait par INSERT … ON CONFLICT dans la transaction appelante :
 * le compteur est verrouillé jusqu'au commit, et une transaction annulée ne consomme aucun numéro.
 */
const timeZone = (s: { timezone: string }) => s.timezone || 'Africa/Kinshasa';

@Injectable()
export class NumberingService {
  async next(db: Db, key: CounterKey, period: string): Promise<number> {
    const rows = await db.$queryRaw<{ value: number }[]>`
      INSERT INTO "counters" ("key", "period", "value") VALUES (${key}, ${period}, 1)
      ON CONFLICT ("key", "period") DO UPDATE SET "value" = "counters"."value" + 1
      RETURNING "value"
    `;
    return Number(rows[0].value);
  }

  /**
   * Code patient selon le format choisi par l'administrateur (ex. PAT-{NNNNNN}, KIN/{AAAA}/{NNNNN}).
   * Le numéro d'ordre vient du compteur PATIENT (remis à zéro selon `reset`) ; un code déjà attribué
   * (ancien format, saisie antérieure) est sauté pour garantir l'unicité.
   */
  async patientCode(db: Db, settings: { timezone: string; patientCodePattern: string; patientCodeReset: string }, now = new Date()): Promise<string> {
    const { isoDate } = labPeriods(now, timeZone(settings));
    const date = { year: isoDate.slice(0, 4), month: isoDate.slice(5, 7), day: isoDate.slice(8, 10) };
    const period = patientCodePeriod(settings.patientCodeReset as PatientCodeReset, date);
    for (let attempt = 0; attempt < 10_000; attempt++) {
      const code = formatPatientCode(settings.patientCodePattern, await this.next(db, 'PATIENT', period), date);
      if (!(await db.patient.findUnique({ where: { code }, select: { id: true } }))) return code;
    }
    throw new Error('Format de code patient saturé : élargissez le numéro d’ordre.');
  }

  /** Code qu'obtiendra le prochain patient (aperçu, sans consommer de numéro). */
  async peekPatientCode(db: Db, settings: { timezone: string; patientCodePattern: string; patientCodeReset: string }, now = new Date()): Promise<string> {
    const { isoDate } = labPeriods(now, timeZone(settings));
    const date = { year: isoDate.slice(0, 4), month: isoDate.slice(5, 7), day: isoDate.slice(8, 10) };
    const period = patientCodePeriod(settings.patientCodeReset as PatientCodeReset, date);
    const counter = await db.counter.findUnique({ where: { key_period: { key: 'PATIENT', period } } });
    let n = (counter?.value ?? 0) + 1;
    for (let attempt = 0; attempt < 1_000; attempt++, n++) {
      const code = formatPatientCode(settings.patientCodePattern, n, date);
      if (!(await db.patient.findUnique({ where: { code }, select: { id: true } }))) return code;
    }
    return formatPatientCode(settings.patientCodePattern, n, date);
  }

  /** DEM-2026-000001 */
  async orderNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `DEM-${year}-${String(await this.next(db, 'ORDER', year)).padStart(6, '0')}`;
  }

  /** 2611220001 : date locale AAMMJJ + rang du jour (code-barres numérique compact). */
  async sampleNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { yymmdd } = labPeriods(now, timeZone);
    return `${yymmdd}${String(await this.next(db, 'SAMPLE', yymmdd)).padStart(4, '0')}`;
  }

  /** FAC-2026-000001 */
  async invoiceNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `FAC-${year}-${String(await this.next(db, 'INVOICE', year)).padStart(6, '0')}`;
  }

  /** REC-2026-000001 */
  async receiptNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `REC-${year}-${String(await this.next(db, 'RECEIPT', year)).padStart(6, '0')}`;
  }

  /** CR-2026-000001 (compte rendu) */
  async reportNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `CR-${year}-${String(await this.next(db, 'REPORT', year)).padStart(6, '0')}`;
  }

  /** NC-2026-0001 (fiche de non-conformité) */
  async qualityIssueNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `NC-${year}-${String(await this.next(db, 'QUALITY_ISSUE', year)).padStart(4, '0')}`;
  }

  /** RET-2026-000001 (versement de rétrocession à un prescripteur) */
  async prescriberPayoutNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `RET-${year}-${String(await this.next(db, 'PRESCRIBER_PAYOUT', year)).padStart(6, '0')}`;
  }

  /** OPC-2026-000001 (opération de caisse : dépense, recette diverse, mouvement de fonds) */
  async cashOperationNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `OPC-${year}-${String(await this.next(db, 'CASH_OPERATION', year)).padStart(6, '0')}`;
  }

  /** CA-2026-000001 : n° d'écriture, séquence par journal et par année de la date comptable. */
  async journalEntryNumber(db: Db, journalCode: string, entryDate: string): Promise<string> {
    const year = entryDate.slice(0, 4);
    return `${journalCode}-${year}-${String(await this.next(db, `JRN_${journalCode}`, year)).padStart(6, '0')}`;
  }

  /** AG-0001 (matricule d'un agent payé), séquence continue */
  async payrollMatricule(db: Db): Promise<string> {
    return `AG-${String(await this.next(db, 'PAYROLL_AGENT', 'ALL')).padStart(4, '0')}`;
  }

  /** BP-2026-000001 (bulletin de paie), par année du mois payé */
  async payrollSlipNumber(db: Db, period: string): Promise<string> {
    const year = period.slice(0, 4);
    return `BP-${year}-${String(await this.next(db, 'PAYROLL_SLIP', year)).padStart(6, '0')}`;
  }

  /** AV-2026-000001 (avance ou prêt à un agent) */
  async payrollAdvanceNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `AV-${year}-${String(await this.next(db, 'PAYROLL_ADVANCE', year)).padStart(6, '0')}`;
  }

  /** CS-2026-0001 */
  async cashSessionNumber(db: Db, timeZone: string, now = new Date()): Promise<string> {
    const { year } = labPeriods(now, timeZone);
    return `CS-${year}-${String(await this.next(db, 'CASH_SESSION', year)).padStart(4, '0')}`;
  }
}
