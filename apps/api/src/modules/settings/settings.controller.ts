import { Body, Controller, Delete, Get, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { labLogoSchema, labSettingsSchema, type LabLogoInput, type LabSettingsDto, type LabSettingsInput } from '@lims/shared';
import type { RequestUser } from '../../core/context/request-context';
import { AnyRole, CurrentUser, Roles, RequireModule } from '../../core/security/decorators';
import { ZodValidationPipe } from '../../core/validation/zod-validation.pipe';
import { SettingsService } from './settings.service';

@Controller('settings/lab')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @AnyRole()
  get(): Promise<LabSettingsDto> {
    return this.settings.get();
  }

  @Put()
  @RequireModule('parametres')
  @Roles('ADMIN')
  update(
    @Body(new ZodValidationPipe(labSettingsSchema)) body: LabSettingsInput,
    @CurrentUser() actor: RequestUser,
  ): Promise<LabSettingsDto> {
    return this.settings.update(body, actor);
  }

  /** Logo du laboratoire (aperçu dans les paramètres). */
  @Get('logo')
  @AnyRole()
  async logo(@Res() res: Response): Promise<void> {
    const logo = await this.settings.getLogo();
    res.setHeader('Content-Type', logo.mimeType);
    res.setHeader('Cache-Control', 'private, no-cache');
    res.setHeader('Last-Modified', logo.updatedAt.toUTCString());
    res.end(logo.data);
  }

  @Put('logo')
  @RequireModule('parametres')
  @Roles('ADMIN')
  setLogo(@Body(new ZodValidationPipe(labLogoSchema)) body: LabLogoInput, @CurrentUser() actor: RequestUser): Promise<LabSettingsDto> {
    return this.settings.setLogo(body, actor);
  }

  @Delete('logo')
  @RequireModule('parametres')
  @Roles('ADMIN')
  deleteLogo(@CurrentUser() actor: RequestUser): Promise<LabSettingsDto> {
    return this.settings.deleteLogo(actor);
  }
}
