import { type CanActivate, type ExecutionContext, Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Role } from '@prisma/client';

export type AuthenticatedRequest = {
  headers: { authorization?: string };
  user: { sub: string; roles: Role[] };
};

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(@Inject(JwtService) private readonly jwt: JwtService) {}

  async canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const authorization = request.headers.authorization;
    if (!authorization?.startsWith('Bearer ')) throw new UnauthorizedException('Connecte-toi pour continuer.');
    try {
      request.user = await this.jwt.verifyAsync<{ sub: string; roles: Role[] }>(authorization.slice(7));
      return true;
    } catch {
      throw new UnauthorizedException('Session expirée. Reconnecte-toi.');
    }
  }
}
