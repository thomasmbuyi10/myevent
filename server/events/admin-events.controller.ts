import { Body, Controller, Get, Inject, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { EventStatus, Role } from '@prisma/client';
import { type AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { EventsService } from './events.service.js';

@Controller('admin/events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminEventsController {
  constructor(@Inject(EventsService) private readonly events: EventsService) {}

  @Get()
  list(@Query('status') status?: EventStatus) {
    return this.events.listForAdmin(status);
  }

  @Patch(':id/review')
  review(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: { decision?: 'approve' | 'reject'; note?: string }) {
    return this.events.review(request.user.sub, id, body.decision, body.note);
  }
}
