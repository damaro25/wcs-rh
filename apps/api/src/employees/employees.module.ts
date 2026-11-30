import { Module } from '@nestjs/common';
import { EmployeesExportService } from './employees-export.service';
import { EmployeesController } from './employees.controller';
import { EmployeesService } from './employees.service';

@Module({
  controllers: [EmployeesController],
  providers: [EmployeesService, EmployeesExportService],
  exports: [EmployeesService],
})
export class EmployeesModule {}
