import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  Patch,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import type { Response } from 'express';
import type { AccessRequest } from '../auth/access.js';
import { actorOf, type TenantRequestAccess } from '../auth/actor.js';
import { RequirePermission, TenantAccess } from '../auth/decorators.js';
import { ZodValidationPipe } from '../common/validation/zod-validation.pipe.js';
import { uuidParam } from '../tenancy/schemas.js';
import { ExpensesService } from './expenses.service.js';
import { ReportsService } from './reports.service.js';
import {
  createExpenseSchema,
  exportQuerySchema,
  listExpensesSchema,
  reportQuerySchema,
  updateExpenseSchema,
  type CreateExpenseInput,
  type ListExpensesQuery,
  type ReportExport,
  type ReportQuery,
  type UpdateExpenseInput,
} from './schemas.js';

type A = TenantRequestAccess;
const id = new ZodValidationPipe(uuidParam);

function sendCsv(res: Response, filename: string, csv: string) {
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
  res.setHeader('Cache-Control', 'no-store');
  res.send(`\uFEFF${csv}`);
}

/**
 * Expenses and reports (playbook Prompt 12). Staff record expenses (expenses.record) and see
 * only their own; owners, admins and managers see all (finance.read); owners and admins
 * change any expense (finance.write). Reports need reports.read.
 */
@Controller()
export class FinanceController {
  constructor(
    private readonly expenses: ExpensesService,
    private readonly reports: ReportsService,
  ) {}

  @Get('expenses')
  @RequirePermission('expenses.record')
  async listExpenses(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(listExpensesSchema)) q: ListExpensesQuery,
    @Res({ passthrough: true }) res: Response,
  ) {
    if (q.format === 'csv') {
      sendCsv(
        res,
        `expenses-${q.from}-to-${q.to}.csv`,
        await this.expenses.csv(actorOf(a, req), q),
      );
      return;
    }
    return this.expenses.list(actorOf(a, req), q);
  }

  @Post('expenses')
  @RequirePermission('expenses.record')
  createExpense(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Body(new ZodValidationPipe(createExpenseSchema)) body: CreateExpenseInput,
  ) {
    return this.expenses.create(actorOf(a, req), body);
  }

  @Post('expenses/sample')
  @RequirePermission('finance.write')
  loadSampleExpenses(@TenantAccess() a: A, @Req() req: AccessRequest) {
    return this.expenses.loadSample(actorOf(a, req));
  }

  @Get('expenses/:id')
  @RequirePermission('expenses.record')
  getExpense(@TenantAccess() a: A, @Req() req: AccessRequest, @Param('id', id) expenseId: string) {
    return this.expenses.get(actorOf(a, req), expenseId);
  }

  @Patch('expenses/:id')
  @RequirePermission('expenses.record')
  updateExpense(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) expenseId: string,
    @Body(new ZodValidationPipe(updateExpenseSchema)) body: UpdateExpenseInput,
  ) {
    return this.expenses.update(actorOf(a, req), expenseId, body);
  }

  @Delete('expenses/:id')
  @HttpCode(200)
  @RequirePermission('expenses.record')
  deleteExpense(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Param('id', id) expenseId: string,
  ) {
    return this.expenses.remove(actorOf(a, req), expenseId);
  }

  @Get('reports')
  @RequirePermission('reports.read')
  report(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery,
  ) {
    return this.reports.report(actorOf(a, req), q);
  }

  @Get('reports/export')
  @RequirePermission('reports.read')
  async export(
    @TenantAccess() a: A,
    @Req() req: AccessRequest,
    @Query(new ZodValidationPipe(reportQuerySchema)) q: ReportQuery,
    @Query(new ZodValidationPipe(exportQuerySchema)) e: { report: ReportExport },
    @Res() res: Response,
  ) {
    const csv = await this.reports.exportCsv(actorOf(a, req), q, e.report);
    sendCsv(res, `${e.report}-${q.from}-to-${q.to}.csv`, csv);
  }
}
