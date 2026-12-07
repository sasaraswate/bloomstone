import { Module } from '@nestjs/common';
import { ExpensesService } from './expenses.service.js';
import { FinanceController } from './finance.controller.js';
import { ReportsService } from './reports.service.js';

/** Expenses and finance/operations reports (playbook Prompt 12). */
@Module({
  controllers: [FinanceController],
  providers: [ExpensesService, ReportsService],
  exports: [ReportsService],
})
export class FinanceModule {}
