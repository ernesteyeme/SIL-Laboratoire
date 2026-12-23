import { Body, Controller, Get, Param, ParseUUIDPipe, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import {
  exportComplementaryFormsQuerySchema,
  saveComplementaryFormSchema,
  type ComplementaryFormDto,
  type ComplementaryFormKind,
  type ExportComplementaryFormsQuery,
  type SaveComplementaryFormInput,
} from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { CurrentUser, RequireModule, Roles } from '../../core/security/decorators';
import { ROLE_GROUPS, rolesOf } from '../../core/security/role-groups';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { ComplementaryFormsService } from './complementary-forms.service';

const uuidPipe = new ParseUUIDPipe({ version: '4' });
/** Techniciens et biologistes seulement ; le service contrôle ensuite l'habilitation au service de l'examen. */
const ANALYSTS = rolesOf(ROLE_GROUPS.ANALYSIS);
/** Lecture et saisie d'une fiche : aussi le data clerk, depuis la demande. */
const FORM = rolesOf(ROLE_GROUPS.COMPLEMENTARY_FORM);

@Controller('complementary-forms')
@RequireModule('paillasses')
@Roles(...ANALYSTS)
export class ComplementaryFormsController {
  constructor(private readonly forms: ComplementaryFormsService) {}

  /** Types de fiches utilisés par les services de la personne (affichage du bouton d'export). */
  @Get('kinds')
  kinds(@CurrentUser() actor: RequestUser): Promise<ComplementaryFormKind[]> {
    return this.forms.kinds(actor);
  }

  @Get('export.xlsx')
  async export(
    @Query(new ZodValidationPipe(exportComplementaryFormsQuerySchema)) query: ExportComplementaryFormsQuery,
    @CurrentUser() actor: RequestUser,
    @Res() res: Response,
  ): Promise<void> {
    const file = await this.forms.exportXlsx(query, actor);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
    res.setHeader('Access-Control-Expose-Headers', 'Content-Disposition, X-Request-Id');
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(file.content);
  }

  @Get('items/:id')
  @RequireModule('paillasses', 'demandes')
  @Roles(...FORM)
  get(@Param('id', uuidPipe) id: string, @CurrentUser() actor: RequestUser): Promise<ComplementaryFormDto> {
    return this.forms.get(id, actor);
  }

  @Put('items/:id')
  @RequireModule('paillasses', 'demandes')
  @Roles(...FORM)
  save(
    @Param('id', uuidPipe) id: string,
    @Body(new ZodValidationPipe(saveComplementaryFormSchema)) body: SaveComplementaryFormInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<ComplementaryFormDto> {
    return this.forms.save(id, body, actor);
  }
}
