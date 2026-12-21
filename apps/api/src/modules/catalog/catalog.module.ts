import { Module } from '@nestjs/common';
import { LabSectionsController, SampleTypesController } from './catalog-structure.controller';
import { CatalogStructureService } from './catalog-structure.service';
import { CatalogImportController } from './catalog-import.controller';
import { CatalogImportService } from './catalog-import.service';
import { CatalogRepository } from './catalog.repository';
import { ExamsController, ParametersController } from './exams.controller';
import { ExamsService } from './exams.service';
import { ParametersService } from './parameters.service';
import { PanelsController } from './panels.controller';
import { PanelsRepository } from './panels.repository';
import { PanelsService } from './panels.service';

@Module({
  controllers: [CatalogImportController, LabSectionsController, SampleTypesController, ExamsController, ParametersController, PanelsController],
  providers: [CatalogImportService, CatalogRepository, CatalogStructureService, ExamsService, ParametersService, PanelsRepository, PanelsService],
  exports: [CatalogRepository],
})
export class CatalogModule {}
