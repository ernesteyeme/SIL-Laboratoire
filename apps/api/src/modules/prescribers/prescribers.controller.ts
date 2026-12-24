import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post, Query } from '@nestjs/common';
import {
  createPrescriberSchema,
  listPrescribersQuerySchema,
  updatePrescriberSchema,
  type CreatePrescriberInput,
  type ListPrescribersQuery,
  type Paginated,
  type PrescriberDto,
  type UpdatePrescriberInput,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, Roles } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { PrescribersService } from './prescribers.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });

@Controller('prescribers')
export class PrescribersController {
  constructor(private readonly prescribers: PrescribersService) {}

  @Get()
  @Roles(...rolesOf(ROLE_GROUPS.ORDER_READ))
  list(@Query(new ZodValidationPipe(listPrescribersQuerySchema)) query: ListPrescribersQuery, @CurrentUser() actor: RequestUser): Promise<Paginated<PrescriberDto>> {
    return this.prescribers.list(query, actor);
  }

  @Get(':id')
  @Roles(...rolesOf(ROLE_GROUPS.ORDER_READ))
  get(@Param('id', uuidPipe) id: string): Promise<PrescriberDto> {
    return this.prescribers.get(id);
  }

  /** Ajout aussi par le data clerk (prescripteur absent de la liste) ; la modification reste à la réception. */
  @Post()
  @Roles(...rolesOf(ROLE_GROUPS.ORDER_ENTRY))
  create(@Body(new ZodValidationPipe(createPrescriberSchema)) body: CreatePrescriberInput): Promise<PrescriberDto> {
    return this.prescribers.create(body);
  }

  @Patch(':id')
  @Roles(...rolesOf(ROLE_GROUPS.REGISTRATION_WRITE))
  update(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(updatePrescriberSchema)) body: UpdatePrescriberInput,
  ): Promise<PrescriberDto> {
    return this.prescribers.update(id, body);
  }
}
