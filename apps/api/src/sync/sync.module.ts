import { Module } from '@nestjs/common';
import { EmployeesModule } from '../employees/employees.module';
import { SyncController } from './sync.controller';
import { SyncService } from './sync.service';

@Module({ imports: [EmployeesModule], controllers: [SyncController], providers: [SyncService] })
export class SyncModule {}
