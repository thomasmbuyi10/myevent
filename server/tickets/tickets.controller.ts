import { Body, Controller, Delete, Get, Inject, Param, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { type AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { TicketsService } from './tickets.service.js';
import type { GeniusPayOperator } from './geniuspay.request.js';
import type { DepositCurrency } from '../../src/geniuspay-money.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class TicketsController {
  constructor(@Inject(TicketsService) private readonly tickets: TicketsService) {}

  @Get('admin/geniuspay-check')
  @Roles(Role.ADMIN)
  geniusPayCheck() {
    return this.tickets.geniusPayCheck();
  }

  @Get('wallet')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  wallet(@Req() request: AuthenticatedRequest) {
    return this.tickets.wallet(request.user.sub);
  }

  @Post('wallet/demo-top-up')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  demoTopUp(@Req() request: AuthenticatedRequest, @Body() body: { amountFc?: number; idempotencyKey?: string }) {
    return this.tickets.demoTopUp(request.user.sub, body.amountFc ?? 0, body.idempotencyKey || '');
  }

  @Post('wallet/deposits')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  createDeposit(@Req() request: AuthenticatedRequest, @Body() body: { amount?: number; currency?: DepositCurrency; amountFc?: number; phone?: string; operator?: GeniusPayOperator; idempotencyKey?: string }) {
    return this.tickets.createDeposit(request.user.sub, body.amount ?? body.amountFc ?? 0, body.currency || 'CDF', body.phone || '', body.operator || 'auto', body.idempotencyKey || '');
  }

  @Get('wallet/deposits/:id')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  depositStatus(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.tickets.depositStatus(request.user.sub, id);
  }

  @Get('tickets/mine')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  listMine(@Req() request: AuthenticatedRequest) {
    return this.tickets.listMine(request.user.sub);
  }

  @Delete('tickets/:id/refund')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  refund(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.tickets.refundTicket(request.user.sub, id);
  }

  @Post('tickets/purchase')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  purchase(@Req() request: AuthenticatedRequest, @Body() body: { ticketTypeId?: string; idempotencyKey?: string }) {
    return this.tickets.purchase(request.user.sub, body.ticketTypeId || '', body.idempotencyKey || '');
  }

  @Post('tickets/scan')
  scan(@Req() request: AuthenticatedRequest, @Body() body: { code?: string; eventId?: string }) {
    return this.tickets.scan(request.user.sub, body.code || '', body.eventId);
  }
}
