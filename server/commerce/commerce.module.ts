import { Module } from '@nestjs/common';
import { RolesGuard } from '../auth/roles.guard';
import { CommerceController } from './commerce.controller';
import { CommerceService } from './commerce.service';
import { AuthModule } from '../auth/auth.module';

@Module({ imports: [AuthModule], controllers: [CommerceController], providers: [CommerceService, RolesGuard] })
export class CommerceModule {}
