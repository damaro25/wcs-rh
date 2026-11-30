import { Module } from '@nestjs/common';
import { FilesModule } from '../files/files.module';
import { ContractsController } from './contracts.controller';
import { ContractsService } from './contracts.service';
import { DeadlinesService } from './deadlines.service';
import { PdfConverter } from './pdf-converter.service';
import { RulesController } from './rules.controller';
import { RulesService } from './rules.service';
import { TemplatesController } from './templates.controller';
import { TemplatesService } from './templates.service';

@Module({
  imports: [FilesModule],
  controllers: [ContractsController, TemplatesController, RulesController],
  providers: [ContractsService, DeadlinesService, TemplatesService, RulesService, PdfConverter],
  exports: [ContractsService, RulesService],
})
export class ContractsModule {}
