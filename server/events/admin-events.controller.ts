import { Body, Controller, Get, Inject, Param, Patch, Query, Req, UseGuards } from '@nestjs/common';
import { EventStatus, Role } from '@prisma/client';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { EventsService } from './events.service';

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
