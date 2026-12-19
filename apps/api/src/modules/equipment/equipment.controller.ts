import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import { createEquipmentSchema, updateEquipmentSchema, type CreateEquipmentInput, type EquipmentDto, type UpdateEquipmentInput } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, RequireModule, Roles } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { EquipmentService } from './equipment.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });

/** Appareils et techniques par service : consultés à la saisie des résultats, gérés par l'administrateur et les biologistes. */
@RequireModule('catalogue')
@Controller('equipment')
export class EquipmentController {
  constructor(private readonly equipment: EquipmentService) {}

  @Get()
  @Roles('ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE')
  list(@CurrentUser() actor: RequestUser, @Query('sectionId') sectionId?: string, @Query('active') active?: string): Promise<EquipmentDto[]> {
    const id = typeof sectionId === 'string' && /^[0-9a-f-]{36}$/i.test(sectionId) ? sectionId : undefined;
    return this.equipment.list(actor, id, active === 'true');
  }

  @Post()
  @Roles('ADMIN', 'BIOLOGISTE')
  create(@Body(new ZodValidationPipe(createEquipmentSchema)) body: CreateEquipmentInput, @CurrentUser() actor: RequestUser): Promise<EquipmentDto> {
    return this.equipment.create(body, actor);
  }

  @Patch(':id')
  @Roles('ADMIN', 'BIOLOGISTE')
  update(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(updateEquipmentSchema)) body: UpdateEquipmentInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<EquipmentDto> {
    return this.equipment.update(id, body, actor);
  }
}
