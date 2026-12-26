import { Body, Controller, Get, Param, ParseUUIDPipe, Patch, Post } from '@nestjs/common';
import { createAntibioticSchema, updateAntibioticSchema, type AntibioticDto, type CreateAntibioticInput, type UpdateAntibioticInput } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, RequireModule, Roles } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { AntibioticsService } from './antibiotics.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });

/** Liste des antibiotiques : lue à la saisie des résultats, gérée au catalogue. */
@Controller('antibiotics')
export class AntibioticsController {
  constructor(private readonly antibiotics: AntibioticsService) {}

  @Get()
  @Roles('ADMIN', 'TECHNICIEN', 'BIOLOGISTE', 'QUALITE')
  list(): Promise<AntibioticDto[]> {
    return this.antibiotics.list();
  }

  @Post()
  @RequireModule('catalogue')
  @Roles('ADMIN', 'BIOLOGISTE')
  create(@Body(new ZodValidationPipe(createAntibioticSchema)) body: CreateAntibioticInput, @CurrentUser() actor: RequestUser): Promise<AntibioticDto> {
    return this.antibiotics.create(body, actor);
  }

  @Patch(':id')
  @RequireModule('catalogue')
  @Roles('ADMIN', 'BIOLOGISTE')
  update(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(updateAntibioticSchema)) body: UpdateAntibioticInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<AntibioticDto> {
    return this.antibiotics.update(id, body, actor);
  }
}
