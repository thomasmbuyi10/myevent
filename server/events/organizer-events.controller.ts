import { Body, Controller, Get, Inject, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { type AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { EventsService, type EventDraftInput } from './events.service.js';

@Controller('organizer/events')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.USER, Role.ORGANIZER, Role.ADMIN)
export class OrganizerEventsController {
  constructor(@Inject(EventsService) private readonly events: EventsService) {}

  @Post(':id/staff')
  assignStaff(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: { email?: string; role?: Role }) {
    return this.events.assignStaff(request.user.sub, id, body.email || '', body.role || Role.CONTROLLER);
  }

  @Get()
  listMine(@Req() request: AuthenticatedRequest) {
    return this.events.listOrganizerEvents(request.user.sub);
  }

  @Post()
  create(@Req() request: AuthenticatedRequest, @Body() body: EventDraftInput) {
    return this.events.createDraft(request.user.sub, body);
  }

  @Patch(':id')
  update(@Req() request: AuthenticatedRequest, @Param('id') id: string, @Body() body: EventDraftInput) {
    return this.events.updateDraft(request.user.sub, id, body);
  }

  @Post(':id/submit')
  submit(@Req() request: AuthenticatedRequest, @Param('id') id: string) {
    return this.events.submitForReview(request.user.sub, id);
  }
}
