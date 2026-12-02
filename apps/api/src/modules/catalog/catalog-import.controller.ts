import { Body, Controller, Get, HttpCode, HttpStatus, Post, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { catalogImportSchema, type CatalogImportInput, type CatalogImportReportDto } from '@lims/shared';
import { RequireModule, Roles } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { CatalogImportService } from './catalog-import.service';

/** Import / export en masse du catalogue (classeur Excel) : administrateur. */
@RequireModule('catalogue')
@Controller('catalog/import')
export class CatalogImportController {
  constructor(private readonly service: CatalogImportService) {}

  /** Modèle à remplir ; `prefill=true` : pré-rempli avec le catalogue actuel (sert aussi d'export). */
  @Get('template')
  @Roles('ADMIN')
  async template(@Query('prefill') prefill: string | undefined, @Res() res: Response): Promise<void> {
    const withData = prefill === 'true';
    const buffer = await this.service.template(withData);
    const day = new Date().toISOString().slice(0, 10);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${withData ? `catalogue_${day}` : 'modele_import_catalogue'}.xlsx"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.end(buffer);
  }

  /** Vérification du fichier : rapport d'erreurs et de ce qui serait créé ou modifié, sans rien enregistrer. */
  @Post('preview')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  preview(@Body(new ZodValidationPipe(catalogImportSchema)) body: CatalogImportInput): Promise<CatalogImportReportDto> {
    return this.service.preview(body);
  }

  /** Import : tout ou rien, refusé s'il reste une erreur ; motif obligatoire. */
  @Post('apply')
  @HttpCode(HttpStatus.OK)
  @Roles('ADMIN')
  apply(@Body(new ZodValidationPipe(catalogImportSchema)) body: CatalogImportInput): Promise<CatalogImportReportDto> {
    return this.service.apply(body);
  }
}
