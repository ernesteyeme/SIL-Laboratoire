import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { canSeePrices, createPanelSchema, updatePanelSchema, type CreatePanelInput, type PanelDto, type Role, type UpdatePanelInput } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { AnyRole, CurrentUser, Roles } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { PanelsService } from './panels.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
const prices = (actor: RequestUser) => canSeePrices(actor.roles as Role[]);
const statusOf = (v: unknown): 'active' | 'inactive' | 'all' => (v === 'inactive' || v === 'all' ? v : 'active');

/** Bilans : mêmes droits que les examens (création par la réception, modification par la réception et les biologistes). */
@Controller('catalog/panels')
export class PanelsController {
  constructor(private readonly panels: PanelsService) {}

  @Get()
  @AnyRole()
  list(@Query('status') status: string | undefined, @CurrentUser() actor: RequestUser): Promise<PanelDto[]> {
    return this.panels.list(statusOf(status), prices(actor));
  }

  @Get(':id')
  @AnyRole()
  get(@Param('id', uuidPipe) id: string, @CurrentUser() actor: RequestUser): Promise<PanelDto> {
    return this.panels.get(id, prices(actor));
  }

  @Post()
  @Roles(...rolesOf(ROLE_GROUPS.CATALOG_EXAM_CREATE))
  async create(@Body(new ZodValidationPipe(createPanelSchema)) body: CreatePanelInput, @CurrentUser() actor: RequestUser): Promise<PanelDto> {
    const panel = await this.panels.create(body);
    return prices(actor) ? panel : { ...panel, price: null, examsTotal: null };
  }

  @Patch(':id')
  @Roles(...rolesOf(ROLE_GROUPS.CATALOG_EXAM_EDIT))
  async update(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(updatePanelSchema)) body: UpdatePanelInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<PanelDto> {
    const panel = await this.panels.update(id, body, actor);
    return prices(actor) ? panel : { ...panel, price: null, examsTotal: null };
  }
}
