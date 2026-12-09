import { Body, Controller, Delete, Get, Inject, Param, Post, Query, Req, UseGuards } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AuthenticatedRequest, JwtAuthGuard } from '../auth/jwt-auth.guard';
import { Roles } from '../auth/roles.decorator';
import { RolesGuard } from '../auth/roles.guard';
import { AdminUsersService } from './admin-users.service';

@Controller('admin/users')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(Role.ADMIN)
export class AdminUsersController {
  constructor(@Inject(AdminUsersService) private readonly users: AdminUsersService) {}

  @Get()
  list(@Query('search') search?: string) {
    return this.users.list(search);
  }

  @Post(':userId/roles')
  assignRole(@Req() request: AuthenticatedRequest, @Param('userId') userId: string, @Body() body: { role?: string; scopeId?: string }) {
    return this.users.assignRole(request.user.sub, userId, body.role, body.scopeId);
  }

  @Delete(':userId/roles/:role')
  removeRole(@Req() request: AuthenticatedRequest, @Param('userId') userId: string, @Param('role') role: string, @Query('scopeId') scopeId?: string) {
    return this.users.removeRole(request.user.sub, userId, role, scopeId);
  }
}
