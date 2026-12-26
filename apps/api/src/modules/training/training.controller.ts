import { Body, Controller, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Post } from '@nestjs/common';
import {
  TRAINING_MANAGE_ROLES,
  trainingAttemptSchema,
  trainingAuthorizationSchema,
  trainingRevokeSchema,
  type MyTrainingDto,
  type TrainingAttemptInput,
  type TrainingAttemptResultDto,
  type TrainingAuthorizationDto,
  type TrainingAuthorizationInput,
  type TrainingProgressDto,
  type TrainingRevokeInput,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { AnyRole, CurrentUser, Roles } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { TrainingService } from './training.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });

/** Formation : chacun suit ses leçons ; l'administrateur et la qualité suivent le personnel et délivrent les habilitations. */
@Controller('training')
export class TrainingController {
  constructor(private readonly training: TrainingService) {}

  @Get('me')
  @AnyRole()
  mine(@CurrentUser() actor: RequestUser): Promise<MyTrainingDto> {
    return this.training.mine(actor);
  }

  @Post('lessons/:lessonId/attempts')
  @HttpCode(HttpStatus.OK)
  @AnyRole()
  attempt(
    @Param('lessonId') lessonId: string,
    @Body(new ZodValidationPipe(trainingAttemptSchema)) body: TrainingAttemptInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<TrainingAttemptResultDto> {
    return this.training.attempt(lessonId, body.answers, actor);
  }

  @Get('progress')
  @Roles(...TRAINING_MANAGE_ROLES)
  progress(@CurrentUser() actor: RequestUser): Promise<TrainingProgressDto[]> {
    return this.training.progress(actor);
  }

  @Post('users/:userId/authorizations')
  @Roles(...TRAINING_MANAGE_ROLES)
  authorize(
    @Param('userId', uuidPipe) userId: string,
    @Body(new ZodValidationPipe(trainingAuthorizationSchema)) body: TrainingAuthorizationInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<TrainingAuthorizationDto> {
    return this.training.authorize(userId, body.note, actor);
  }

  @Get('authorizations/:id')
  @AnyRole()
  authorization(@Param('id', uuidPipe) id: string, @CurrentUser() actor: RequestUser): Promise<TrainingAuthorizationDto> {
    return this.training.authorization(id, actor);
  }

  @Post('authorizations/:id/revoke')
  @HttpCode(HttpStatus.OK)
  @Roles(...TRAINING_MANAGE_ROLES)
  revoke(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(trainingRevokeSchema)) body: TrainingRevokeInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<TrainingAuthorizationDto> {
    return this.training.revoke(id, body.reason, actor);
  }
}
