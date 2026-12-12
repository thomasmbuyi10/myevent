import { BadRequestException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';

@Injectable()
export class AdminUsersService {
  constructor(@Inject(PrismaService) private readonly prisma: PrismaService) {}

  list(search?: string) {
    const query = search?.trim();
    return this.prisma.user.findMany({
      where: query ? { OR: [{ email: { contains: query, mode: 'insensitive' } }, { phone: { contains: query } }, { displayName: { contains: query, mode: 'insensitive' } }] } : undefined,
      take: 100,
      orderBy: { createdAt: 'desc' },
      select: { id: true, email: true, phone: true, displayName: true, isActive: true, roles: { select: { role: true, scopeId: true } } },
    });
  }

  async assignRole(actorId: string, userId: string, requestedRole?: string, scopeId?: string) {
    if (!requestedRole || !Object.values(Role).includes(requestedRole as Role)) throw new BadRequestException('Rôle invalide.');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true } });
    if (!user) throw new NotFoundException('Utilisateur introuvable.');
    const role = requestedRole as Role;
    const assigned = await this.prisma.roleAssignment.findFirst({ where: { userId, role, scopeId: scopeId || null } });
    if (assigned) return assigned;
    const result = await this.prisma.roleAssignment.create({ data: { userId, role, scopeId: scopeId || null } });
    await this.prisma.auditLog.create({ data: { actorId, action: 'ROLE_ASSIGNED', target: userId, details: { role, scopeId: scopeId || null } } });
    return result;
  }

  async removeRole(actorId: string, userId: string, requestedRole: string, scopeId?: string) {
    if (!Object.values(Role).includes(requestedRole as Role)) throw new BadRequestException('Rôle invalide.');
    const role = requestedRole as Role;
    if (role === Role.ADMIN) {
      const otherAdmins = await this.prisma.roleAssignment.count({ where: { role: Role.ADMIN, userId: { not: userId } } });
      if (otherAdmins === 0) throw new BadRequestException('Il faut garder au moins un administrateur.');
    }
    const assignment = await this.prisma.roleAssignment.findFirst({ where: { userId, role, scopeId: scopeId || null } });
    if (!assignment) throw new NotFoundException('Rôle introuvable pour cet utilisateur.');
    await this.prisma.$transaction([
      this.prisma.roleAssignment.delete({ where: { id: assignment.id } }),
      this.prisma.auditLog.create({ data: { actorId, action: 'ROLE_REMOVED', target: userId, details: { role, scopeId: scopeId || null } } }),
    ]);
    return { removed: true };
  }
}
