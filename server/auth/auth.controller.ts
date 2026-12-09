import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service';
import { JwtAuthGuard, type AuthenticatedRequest } from './jwt-auth.guard';

@Controller('auth')
export class AuthController {
  constructor(@Inject(AuthService) private readonly auth: AuthService) {}

  @Post('request-code')
  @HttpCode(200)
  requestCode(@Body() body: { email?: string }) {
    return this.auth.requestCode(body.email || '');
  }

  @Post('verify-code')
  @HttpCode(200)
  verifyCode(@Body() body: { email?: string; code?: string }) {
    return this.auth.verifyCode(body.email || '', body.code || '');
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  currentUser(@Req() request: AuthenticatedRequest) {
    return this.auth.currentUser(request.user.sub);
  }
}
