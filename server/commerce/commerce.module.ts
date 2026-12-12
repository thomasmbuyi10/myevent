import { Module } from '@nestjs/common';
import { RolesGuard } from '../auth/roles.guard.js';
import { CommerceController } from './commerce.controller.js';
import { CommerceService } from './commerce.service.js';
import { AuthModule } from '../auth/auth.module.js';

@Module({ imports: [AuthModule], controllers: [CommerceController], providers: [CommerceService, RolesGuard] })
export class CommerceModule {}
