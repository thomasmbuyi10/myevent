import { Body, Controller, Get, Inject, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { type AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { CommerceService } from './commerce.service.js';

@Controller()
@UseGuards(JwtAuthGuard, RolesGuard)
export class CommerceController {
  constructor(@Inject(CommerceService) private readonly commerce: CommerceService) {}

  @Get('admin/commission-rules')
  @Roles(Role.ADMIN)
  listCommissionRules() {
    return this.commerce.listCommissionRules();
  }

  @Get('admin/commission-report')
  @Roles(Role.ADMIN)
  commissionReport() {
    return this.commerce.getCommissionReport();
  }

  @Patch('admin/commission-rules/:kind')
  @Roles(Role.ADMIN)
  updateCommissionRule(@Param('kind') kind: string, @Body() body: { rateBps?: number; isActive?: boolean }) {
    return this.commerce.updateCommissionRule(kind, body);
  }

  @Post('services/purchase')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  purchaseService(@Req() request: AuthenticatedRequest, @Body() body: { serviceId?: string; quantity?: number; idempotencyKey?: string }) {
    return this.commerce.purchaseService(request.user.sub, body.serviceId || '', body.quantity ?? 1, body.idempotencyKey || '');
  }

  @Get('invitations/mine')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  listInvitations(@Req() request: AuthenticatedRequest) {
    return this.commerce.listInvitations(request.user.sub);
  }

  @Post('invitations/:id/claim')
  @Roles(Role.USER, Role.ORGANIZER, Role.VENDOR, Role.CONTROLLER, Role.ADMIN)
  claimInvitation(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.commerce.claimInvitation(request.user.sub, id);
  }

  @Post('organizer/events/:id/invitations')
  @Roles(Role.ORGANIZER)
  createInvitation(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: { recipient?: string }) {
    return this.commerce.createInvitation(request.user.sub, id, body.recipient);
  }
}
