import { Body, Controller, Get, HttpCode, Inject, Post, Req, UseGuards } from '@nestjs/common';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard, type AuthenticatedRequest } from './jwt-auth.guard.js';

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
  verifyCode(@Body() body: { email?: string; code?: string; displayName?: string; password?: string }) {
    return this.auth.verifyCode(body.email || '', body.code || '', body.displayName || body.password ? { displayName: body.displayName, password: body.password } : undefined);
  }

  @Post('login-password')
  @HttpCode(200)
  loginWithPassword(@Body() body: { email?: string; password?: string }) {
    return this.auth.loginWithPassword(body.email || '', body.password || '');
  }

  @Post('set-password')
  @HttpCode(200)
  @UseGuards(JwtAuthGuard)
  setPassword(@Req() request: AuthenticatedRequest, @Body() body: { password?: string }) {
    return this.auth.setPassword(request.user.sub, body.password || '');
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  currentUser(@Req() request: AuthenticatedRequest) {
    return this.auth.currentUser(request.user.sub);
  }
}
