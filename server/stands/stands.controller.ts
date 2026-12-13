import { Body, Controller, Get, Headers, Inject, Param, Patch, Post, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { type AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard.js';
import { Roles } from '../auth/roles.decorator.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { StandsService } from './stands.service.js';

@Controller('organizer/events/:eventId/stands')
@UseGuards(JwtAuthGuard, RolesGuard)
export class OrganizerStandsController {
  constructor(@Inject(StandsService) private readonly stands: StandsService) {}

  @Post()
  @Roles(Role.USER, Role.ORGANIZER, Role.ADMIN)
  create(@Req() request: AuthenticatedRequest, @Param('eventId') eventId: string, @Body() body: { stands?: Array<{ name?: string; managerEmail?: string }> }) {
    return this.stands.createForEvent(request.user.sub, eventId, body);
  }
}

@Controller('stands')
export class StandsController {
  constructor(@Inject(StandsService) private readonly stands: StandsService) {}

  @Get(':slug')
  publicStand(@Param('slug') slug: string) {
    return this.stands.publicStand(slug);
  }

  @Post(':slug/orders')
  @UseGuards(JwtAuthGuard)
  createOrder(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Body() body: { items?: Array<{ itemId?: string; quantity?: number }>; idempotencyKey?: string }) {
    return this.stands.createOrder(request.user.sub, slug, body);
  }

  @Get(':slug/orders/:orderId')
  @UseGuards(JwtAuthGuard)
  customerOrder(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Param('orderId') orderId: string) {
    return this.stands.customerOrderStatus(request.user.sub, slug, orderId);
  }

  @Post(':slug/orders/:orderId/cancel')
  @UseGuards(JwtAuthGuard)
  cancelOrder(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Param('orderId') orderId: string) {
    return this.stands.cancelOrder(request.user.sub, slug, orderId);
  }

  @Get(':slug/manage')
  manage(@Param('slug') slug: string, @Headers('x-stand-manager-token') token = '') {
    return this.stands.manageStand(slug, token);
  }

  @Post(':slug/manage/claim')
  @UseGuards(JwtAuthGuard)
  claimManager(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Headers('x-stand-manager-token') token = '') {
    return this.stands.claimManager(slug, token, request.user.sub);
  }

  @Get(':slug/manage/orders')
  pendingOrders(@Param('slug') slug: string, @Headers('x-stand-manager-token') token = '') {
    return this.stands.pendingOrders(slug, token);
  }

  @Post(':slug/manage/orders/:orderId/confirm')
  @UseGuards(JwtAuthGuard)
  confirmOrder(@Req() request: AuthenticatedRequest, @Param('slug') slug: string, @Param('orderId') orderId: string, @Headers('x-stand-manager-token') token = '') {
    return this.stands.confirmOrder(request.user.sub, slug, token, orderId);
  }

  @Patch(':slug/manage')
  update(@Param('slug') slug: string, @Headers('x-stand-manager-token') token = '', @Body() body: { name?: string; description?: string | null; menuImageUrl?: string | null }) {
    return this.stands.updateStand(slug, token, body);
  }

  @Post(':slug/manage/items')
  addItem(@Param('slug') slug: string, @Headers('x-stand-manager-token') token = '', @Body() body: { name?: string; description?: string; priceFc?: number; imageUrl?: string }) {
    return this.stands.addItem(slug, token, body);
  }

  @Patch(':slug/manage/items/:itemId')
  updateItem(@Param('slug') slug: string, @Param('itemId') itemId: string, @Headers('x-stand-manager-token') token = '', @Body() body: { name?: string; description?: string | null; priceFc?: number; imageUrl?: string | null; isAvailable?: boolean }) {
    return this.stands.updateItem(slug, token, itemId, body);
  }
}
