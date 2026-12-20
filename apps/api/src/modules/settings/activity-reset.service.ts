import { Injectable, Logger } from '@nestjs/common';
import type { ActivityCountsDto, ActivityResetDto, ActivityResetInput } from '@lims/shared';
import { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError } from '../../core/errors/domain.exception';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { AuthService } from '../auth/auth.service';

/**
 * Remise à zéro des données d'activité, de la paie et de la piste d'audit (fin de formation, mise en service).
 * Le vidage est fait par la fonction PostgreSQL activity_reset(), qui archive d'abord toutes les lignes :
 * le rôle de l'application n'a pas le droit de vider les tables lui-même.
 */
@Injectable()
export class ActivityResetService {
  private readonly logger = new Logger(ActivityResetService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly auth: AuthService,
    private readonly audit: AuditService,
  ) {}

  async counts(db: Db = this.prisma): Promise<ActivityCountsDto> {
    const [{ tables }] = await db.$queryRaw<[{ tables: string[] }]>`SELECT activity_tables() AS tables`;
    const parts = tables.map((t) => Prisma.sql`SELECT ${t}::text AS name, count(*)::int AS n FROM ${Prisma.raw(`"${t}"`)}`);
    const rows = await db.$queryRaw<{ name: string; n: number }[]>(Prisma.join(parts, ' UNION ALL '));
    const n = new Map(rows.map((r) => [r.name, r.n]));
    const of = (table: string) => n.get(table) ?? 0;
    return {
      patients: of('patients'),
      orders: of('lab_orders'),
      samples: of('samples'),
      results: of('test_results'),
      invoices: of('invoices'),
      payments: of('payments'),
      cashSessions: of('cash_sessions'),
      cashOperations: of('cash_operations'),
      journalEntries: of('journal_entries'),
      payrollAgents: of('agents_paie'),
      payrollAdvances: of('avances_paie'),
      payrollSlips: of('bulletins_paie'),
      auditEntries: of('audit_log'),
      total: rows.reduce((sum, r) => sum + r.n, 0),
    };
  }

  async reset(input: ActivityResetInput, actor: RequestUser): Promise<ActivityResetDto> {
    await this.auth.confirmPassword(actor, input.password);
    const result = await this.prisma.$transaction(
      async (tx) => {
        const deleted = await this.counts(tx);
        const [{ done }] = await tx.$queryRaw<[{ done: { archive: string; lastSeq: string | null; lastHash: string | null } }]>`SELECT activity_reset() AS done`.catch((error: unknown) => {
          // 55P03 : une saisie ou une sauvegarde en cours garde une table plus de 10 s.
          if (String((error as Error)?.message).includes('55P03') || JSON.stringify(error).includes('55P03')) {
            throw new BusinessRuleError('DATABASE_BUSY', 'Une saisie ou une sauvegarde est en cours : rien n’a été supprimé. Réessayez dans une minute.');
          }
          throw error;
        });
        // Première entrée de la nouvelle piste d'audit : elle désigne l'ancienne par sa dernière empreinte.
        await this.audit.record(tx, {
          action: 'DELETE',
          entity: 'Database',
          entityId: done.archive,
          before: { ...deleted, auditLastSeq: done.lastSeq, auditLastHash: done.lastHash },
          reason: input.reason,
        });
        return { archive: done.archive, deleted };
      },
      { maxWait: 10_000, timeout: 300_000 },
    );
    this.logger.warn(`Données d'activité remises à zéro par « ${actor.username} » (archive ${result.archive}).`);
    return result;
  }
}
