import { Injectable } from '@nestjs/common';
import {
  addMonths,
  TRAINING_MANAGE_ROLES,
  TRAINING_VALIDITY_MONTHS,
  type MyTrainingDto,
  type Role,
  type TrainingAttemptResultDto,
  type TrainingAuthorizationDto,
  type TrainingProgressDto,
} from '@lims/shared';
import type { Prisma } from '../../generated/prisma/client';
import { AuditService } from '../../core/audit/audit.service';
import type { RequestUser } from '../../core/context/request-context';
import { BusinessRuleError, NotFoundError } from '../../core/errors/domain.exception';
import { PrismaService, type Db } from '../../core/prisma/prisma.service';
import { TRAINING_LESSONS } from './training.content';
import { authorizationStatus, grade, isRequired, lessonStatus } from './training.rules';

const authorizationInclude = {
  user: { select: { id: true, fullName: true, username: true } },
  grantedBy: { select: { fullName: true } },
} as const satisfies Prisma.TrainingAuthorizationInclude;
type AuthorizationRow = Prisma.TrainingAuthorizationGetPayload<{ include: typeof authorizationInclude }>;

const userSelect = {
  id: true,
  fullName: true,
  username: true,
  roles: true,
  sections: { select: { section: { select: { name: true } } } },
  trainingAttempts: { select: { lessonId: true, lessonVersion: true, passed: true, takenAt: true, score: true, total: true }, orderBy: { takenAt: 'desc' } },
  trainingAuthorizations: { include: authorizationInclude, orderBy: { grantedAt: 'desc' }, take: 1 },
} as const satisfies Prisma.UserSelect;
type UserRow = Prisma.UserGetPayload<{ select: typeof userSelect }>;

function toAuthorizationDto(a: AuthorizationRow): TrainingAuthorizationDto {
  return {
    id: a.id,
    user: a.user,
    roles: a.roles,
    sections: a.sections,
    note: a.note,
    lessons: a.lessons,
    grantedBy: a.grantedBy.fullName,
    grantedAt: a.grantedAt.toISOString(),
    expiresAt: a.expiresAt.toISOString(),
    revokedAt: a.revokedAt?.toISOString() ?? null,
    revokeReason: a.revokeReason,
  };
}

const sectionsOf = (u: UserRow) => u.sections.map((s) => s.section.name).sort((a, b) => a.localeCompare(b, 'fr'));

@Injectable()
export class TrainingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** Leçons du compte ; les formateurs voient aussi celles des autres métiers. */
  async mine(actor: RequestUser): Promise<MyTrainingDto> {
    const user = await this.load(actor.id, this.prisma);
    const now = new Date();
    const isTrainer = user.roles.some((r) => (TRAINING_MANAGE_ROLES as readonly Role[]).includes(r));
    const lessons = TRAINING_LESSONS.filter((l) => isTrainer || isRequired(l, user.roles)).map((l) => {
      const { status, validUntil } = lessonStatus(l, user.trainingAttempts, now);
      const own = user.trainingAttempts.filter((a) => a.lessonId === l.id);
      return {
        id: l.id,
        title: l.title,
        minutes: l.minutes,
        required: isRequired(l, user.roles),
        roles: l.roles,
        steps: l.steps,
        warning: l.warning,
        practice: l.practice,
        link: l.link ?? null,
        quiz: l.quiz.map(({ question, options }) => ({ question, options })),
        status,
        attempts: own.length,
        lastScore: own[0] ? { score: own[0].score, total: own[0].total, takenAt: own[0].takenAt.toISOString() } : null,
        validUntil: validUntil?.toISOString() ?? null,
      };
    });
    const required = lessons.filter((l) => l.required);
    const authorization = user.trainingAuthorizations[0] ?? null;
    return {
      lessons: [...required, ...lessons.filter((l) => !l.required)],
      required: required.length,
      passed: required.filter((l) => l.status === 'PASSED').length,
      authorizationStatus: authorizationStatus(authorization, { roles: user.roles, sections: sectionsOf(user) }, now),
      authorization: authorization ? toAuthorizationDto(authorization) : null,
    };
  }

  async attempt(lessonId: string, answers: number[], actor: RequestUser): Promise<TrainingAttemptResultDto> {
    const lesson = TRAINING_LESSONS.find((l) => l.id === lessonId);
    if (!lesson) throw new NotFoundError('Leçon', lessonId);
    const isTrainer = actor.roles.some((r) => (TRAINING_MANAGE_ROLES as readonly Role[]).includes(r));
    if (!isTrainer && !isRequired(lesson, actor.roles)) throw new NotFoundError('Leçon', lessonId);
    if (answers.length !== lesson.quiz.length) {
      throw new BusinessRuleError('TRAINING_ANSWERS_INCOMPLETE', 'Répondez à toutes les questions avant de valider le quiz.');
    }
    const result = grade(lesson, answers);
    await this.prisma.$transaction(async (tx) => {
      const row = await tx.trainingAttempt.create({
        data: { userId: actor.id, lessonId, lessonVersion: lesson.version, answers, ...result },
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'TrainingAttempt',
        entityId: row.id,
        after: { lesson: lesson.title, score: `${result.score}/${result.total}`, passed: result.passed },
        reason: `Quiz de formation « ${lesson.title} » ${result.passed ? 'réussi' : 'non réussi'}`,
      });
    });
    return {
      ...result,
      corrections: lesson.quiz.map((q, i) => ({
        correct: q.answer === answers[i],
        answer: result.passed ? q.answer : null,
        why: result.passed ? q.why : null,
      })),
    };
  }

  /** Personnel actif, avec les leçons manquantes et l'habilitation. */
  async progress(actor: RequestUser): Promise<TrainingProgressDto[]> {
    const users = await this.prisma.user.findMany({
      where: { isActive: true, isServiceAccount: false },
      select: userSelect,
      orderBy: { fullName: 'asc' },
    });
    const now = new Date();
    return users.map((u) => this.toProgress(u, actor, now));
  }

  async authorize(userId: string, note: string, actor: RequestUser): Promise<TrainingAuthorizationDto> {
    if (userId === actor.id) throw new BusinessRuleError('TRAINING_SELF_AUTHORIZATION', 'Une autre personne doit délivrer votre habilitation.');
    return this.prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT 1 FROM "users" WHERE "id" = ${userId}::uuid FOR UPDATE`;
      const user = await this.load(userId, tx);
      const now = new Date();
      const progress = this.toProgress(user, actor, now);
      if (progress.missing.length > 0) {
        throw new BusinessRuleError('TRAINING_INCOMPLETE', `Leçons à réussir avant l’habilitation : ${progress.missing.join(', ')}.`);
      }
      const row = await tx.trainingAuthorization.create({
        data: {
          userId,
          roles: user.roles,
          sections: sectionsOf(user),
          lessons: TRAINING_LESSONS.filter((l) => isRequired(l, user.roles)).map((l) => l.title),
          note,
          grantedById: actor.id,
          grantedAt: now,
          expiresAt: addMonths(now, TRAINING_VALIDITY_MONTHS),
        },
        include: authorizationInclude,
      });
      await this.audit.record(tx, {
        action: 'CREATE',
        entity: 'TrainingAuthorization',
        entityId: row.id,
        after: { user: user.username, roles: row.roles, sections: row.sections, expiresAt: row.expiresAt, note },
        reason: `Habilitation délivrée à ${user.fullName}`,
      });
      return toAuthorizationDto(row);
    });
  }

  async authorization(id: string, actor: RequestUser): Promise<TrainingAuthorizationDto> {
    const row = await this.prisma.trainingAuthorization.findUnique({ where: { id }, include: authorizationInclude });
    const allowed = row && (row.userId === actor.id || actor.roles.some((r) => (TRAINING_MANAGE_ROLES as readonly Role[]).includes(r)));
    if (!allowed) throw new NotFoundError('Habilitation', id);
    return toAuthorizationDto(row);
  }

  async revoke(id: string, reason: string, actor: RequestUser): Promise<TrainingAuthorizationDto> {
    return this.prisma.$transaction(async (tx) => {
      const updated = await tx.trainingAuthorization.updateMany({
        where: { id, revokedAt: null },
        data: { revokedAt: new Date(), revokedById: actor.id, revokeReason: reason },
      });
      const row = await tx.trainingAuthorization.findUnique({ where: { id }, include: authorizationInclude });
      if (!row) throw new NotFoundError('Habilitation', id);
      if (updated.count === 0) throw new BusinessRuleError('TRAINING_ALREADY_REVOKED', 'Cette habilitation est déjà retirée.');
      await this.audit.record(tx, {
        action: 'UPDATE',
        entity: 'TrainingAuthorization',
        entityId: id,
        before: { revokedAt: null },
        after: { revokedAt: row.revokedAt, user: row.user.username },
        reason: `Habilitation de ${row.user.fullName} retirée : ${reason}`,
      });
      return toAuthorizationDto(row);
    });
  }

  private async load(id: string, db: Db): Promise<UserRow> {
    const user = await db.user.findFirst({ where: { id, isActive: true, isServiceAccount: false }, select: userSelect });
    if (!user) throw new NotFoundError('Utilisateur', id);
    return user;
  }

  private toProgress(u: UserRow, actor: RequestUser, now: Date): TrainingProgressDto {
    const required = TRAINING_LESSONS.filter((l) => isRequired(l, u.roles));
    const missing = required.filter((l) => lessonStatus(l, u.trainingAttempts, now).status !== 'PASSED').map((l) => l.title);
    const latest = u.trainingAuthorizations[0] ?? null;
    return {
      user: { id: u.id, fullName: u.fullName, username: u.username },
      roles: u.roles,
      sections: sectionsOf(u),
      required: required.length,
      passed: required.length - missing.length,
      missing,
      authorizationStatus: authorizationStatus(latest, { roles: u.roles, sections: sectionsOf(u) }, now),
      authorization: latest ? toAuthorizationDto(latest) : null,
      canAuthorize: u.id !== actor.id && missing.length === 0,
    };
  }
}
