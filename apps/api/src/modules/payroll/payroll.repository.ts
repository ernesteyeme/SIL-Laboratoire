import { Injectable } from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';

const by = { select: { fullName: true } } as const;

export const scaleInclude = { createdBy: by } as const satisfies Prisma.PayrollScaleInclude;
export type ScaleRow = Prisma.PayrollScaleGetPayload<{ include: typeof scaleInclude }>;

export const agentInclude = { user: { select: { id: true, username: true } }, scales: { include: scaleInclude } } as const satisfies Prisma.PayrollAgentInclude;
export type AgentRow = Prisma.PayrollAgentGetPayload<{ include: typeof agentInclude }>;

export const advanceInclude = {
  agent: { select: { id: true, matricule: true, fullName: true } },
  createdBy: by,
  // Seules les retenues des paies clôturées réduisent le solde.
  repayments: { where: { slip: { period: { status: 'CLOSED' } } }, select: { advanceAmount: true, slip: { select: { period: { select: { period: true } } } } } },
} as const satisfies Prisma.PayrollAdvanceInclude;
export type AdvanceRow = Prisma.PayrollAdvanceGetPayload<{ include: typeof advanceInclude }>;

export const periodInclude = {
  createdBy: by,
  closedBy: by,
  slips: {
    orderBy: [{ fullName: 'asc' }, { matricule: 'asc' }],
    include: { repayments: { include: { advance: { include: advanceInclude } }, orderBy: { advance: { number: 'asc' } } } },
  },
} as const satisfies Prisma.PayrollPeriodInclude;
export type PeriodRow = Prisma.PayrollPeriodGetPayload<{ include: typeof periodInclude }>;
export type SlipRow = PeriodRow['slips'][number];

@Injectable()
export class PayrollRepository {
  constructor(private readonly prisma: PrismaService) {}

  /** Toutes les écritures de la paie passent une par une : le calcul lit plusieurs tables qui doivent rester cohérentes. */
  async lock(db: Db): Promise<void> {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('smartlis.paie'))`;
  }

  agents(db: Db = this.prisma): Promise<AgentRow[]> {
    return db.payrollAgent.findMany({ include: agentInclude, orderBy: [{ fullName: 'asc' }, { matricule: 'asc' }] });
  }
  agent(id: string, db: Db = this.prisma): Promise<AgentRow | null> {
    return db.payrollAgent.findUnique({ where: { id }, include: agentInclude });
  }
  advances(db: Db = this.prisma): Promise<AdvanceRow[]> {
    return db.payrollAdvance.findMany({ include: advanceInclude, orderBy: { number: 'desc' } });
  }
  advance(id: string, db: Db = this.prisma): Promise<AdvanceRow | null> {
    return db.payrollAdvance.findUnique({ where: { id }, include: advanceInclude });
  }
  /** Avances et prêts à retenir pour un mois. */
  advancesDue(period: string, db: Db): Promise<AdvanceRow[]> {
    return db.payrollAdvance.findMany({ where: { status: 'ACTIVE', firstPeriod: { lte: period } }, include: advanceInclude, orderBy: { number: 'asc' } });
  }

  period(period: string, db: Db = this.prisma): Promise<PeriodRow | null> {
    return db.payrollPeriod.findUnique({ where: { period }, include: periodInclude });
  }
  periodSummaries(db: Db = this.prisma) {
    return db.payrollPeriod.findMany({ include: { closedBy: by, slips: { select: { gross: true, totalDeductions: true, net: true } } }, orderBy: { period: 'desc' } });
  }
  draft(db: Db) {
    return db.payrollPeriod.findFirst({ where: { status: 'DRAFT' }, select: { period: true } });
  }
  async lastClosed(db: Db = this.prisma): Promise<string | null> {
    const p = await db.payrollPeriod.findFirst({ where: { status: 'CLOSED' }, orderBy: { period: 'desc' }, select: { period: true } });
    return p?.period ?? null;
  }

  /** Remplace les bulletins d'un brouillon (les identifiants fournis sont conservés). */
  async replaceSlips(periodId: string, slips: Prisma.PayrollSlipCreateManyInput[], repayments: Prisma.PayrollRepaymentCreateManyInput[], db: Db): Promise<void> {
    await db.payrollSlip.deleteMany({ where: { periodId } });
    await db.payrollSlip.createMany({ data: slips });
    await db.payrollRepayment.createMany({ data: repayments });
  }

  /** Agent portant déjà ce matricule (sans tenir compte de la casse). */
  matriculeOwner(matricule: string, db: Db) {
    return db.payrollAgent.findFirst({ where: { matricule: { equals: matricule, mode: 'insensitive' } }, select: { id: true, fullName: true } });
  }
  lastRate() {
    return this.prisma.exchangeRate.findFirst({ orderBy: { effectiveDate: 'desc' } });
  }

  linkableUsers() {
    return this.prisma.user.findMany({
      where: { isServiceAccount: false, isActive: true, payrollAgent: null },
      select: { id: true, username: true, fullName: true },
      orderBy: { fullName: 'asc' },
    });
  }
}
