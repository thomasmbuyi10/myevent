import { Module } from '@nestjs/common';
import { EventsModule } from './events/events.module.js';
import { PrismaModule } from './prisma/prisma.module.js';
import { HealthController } from './health.controller.js';
import { AuthModule } from './auth/auth.module.js';
import { AdminModule } from './admin/admin.module.js';
import { TicketsModule } from './tickets/tickets.module.js';
import { CommerceModule } from './commerce/commerce.module.js';
import { StandsModule } from './stands/stands.module.js';

@Module({
  imports: [PrismaModule, AuthModule, EventsModule, AdminModule, TicketsModule, CommerceModule, StandsModule],
  controllers: [HealthController],
})
export class AppModule {}
