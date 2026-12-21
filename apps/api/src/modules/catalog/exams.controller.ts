import { Body, Controller, Delete, Get, HttpCode, HttpStatus, Param, ParseUUIDPipe, Patch, Post, Put, Query } from '@nestjs/common';
import {
  createExamSchema,
  createParameterSchema,
  deleteWithReasonSchema,
  listExamsQuerySchema,
  referenceRangeSchema,
  updateExamSchema,
  updateParameterSchema,
  type CreateExamInput,
  type CreateParameterInput,
  type DeleteWithReasonInput,
  type ExamDetailDto,
  type ExamListItemDto,
  type ExamParameterDto,
  type ListExamsQuery,
  type Paginated,
  type ReferenceRangeDto,
  type ReferenceRangeInput,
  type UpdateExamInput,
  type UpdateParameterInput,
  canSeePrices,
  type Role,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { AnyRole, CurrentUser, Roles } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { ExamsService } from './exams.service';
import { ParametersService } from './parameters.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });

/** Les services d'analyse ne voient pas les tarifs (v1.18.0). */
function withPrice<T extends { price: string | null }>(exam: T, actor: RequestUser): T {
  return canSeePrices(actor.roles as Role[]) ? exam : { ...exam, price: null };
}
const EXAM_CREATE = rolesOf(ROLE_GROUPS.CATALOG_EXAM_CREATE);
const EXAM_EDIT = rolesOf(ROLE_GROUPS.CATALOG_EXAM_EDIT);
const PARAMETER_WRITE = rolesOf(ROLE_GROUPS.CATALOG_PARAMETER_WRITE);

@Controller('catalog/exams')
export class ExamsController {
  constructor(
    private readonly exams: ExamsService,
    private readonly parameters: ParametersService,
  ) {}

  @Get()
  @AnyRole()
  async list(@Query(new ZodValidationPipe(listExamsQuerySchema)) query: ListExamsQuery, @CurrentUser() actor: RequestUser): Promise<Paginated<ExamListItemDto>> {
    const page = await this.exams.list(query);
    return { ...page, items: page.items.map((e) => withPrice(e, actor)) };
  }

  @Get(':id')
  @AnyRole()
  async get(@Param('id', uuidPipe) id: string, @CurrentUser() actor: RequestUser): Promise<ExamDetailDto> {
    return withPrice(await this.exams.get(id), actor);
  }

  @Post()
  @Roles(...EXAM_CREATE)
  async create(@Body(new ZodValidationPipe(createExamSchema)) body: CreateExamInput, @CurrentUser() actor: RequestUser): Promise<ExamDetailDto> {
    return withPrice(await this.exams.create(body), actor);
  }

  @Patch(':id')
  @Roles(...EXAM_EDIT)
  async update(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(updateExamSchema)) body: UpdateExamInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<ExamDetailDto> {
    return withPrice(await this.exams.update(id, body, actor), actor);
  }

  @Post(':id/parameters')
  @Roles(...PARAMETER_WRITE)
  addParameter(
    @Param('id', uuidPipe) examId: string,
    @Body(new ZodValidationPipe(createParameterSchema)) body: CreateParameterInput,
  ): Promise<ExamParameterDto> {
    return this.parameters.create(examId, body);
  }
}

@Controller('catalog')
export class ParametersController {
  constructor(private readonly parameters: ParametersService) {}

  @Patch('parameters/:id')
  @Roles(...PARAMETER_WRITE)
  updateParameter(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(updateParameterSchema)) body: UpdateParameterInput,
  ): Promise<ExamParameterDto> {
    return this.parameters.update(id, body);
  }

  @Post('parameters/:id/reference-ranges')
  @Roles(...PARAMETER_WRITE)
  addRange(
    @Param('id', uuidPipe) parameterId: string,
    @Body(new ZodValidationPipe(referenceRangeSchema)) body: ReferenceRangeInput,
  ): Promise<ReferenceRangeDto> {
    return this.parameters.createRange(parameterId, body);
  }

  @Put('reference-ranges/:id')
  @Roles(...PARAMETER_WRITE)
  updateRange(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(referenceRangeSchema)) body: ReferenceRangeInput,
  ): Promise<ReferenceRangeDto> {
    return this.parameters.updateRange(id, body);
  }

  @Delete('reference-ranges/:id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @Roles(...PARAMETER_WRITE)
  deleteRange(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(deleteWithReasonSchema)) body: DeleteWithReasonInput,
  ): Promise<void> {
    return this.parameters.deleteRange(id, body);
  }
}
