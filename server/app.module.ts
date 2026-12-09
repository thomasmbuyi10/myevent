import { Module } from '@nestjs/common';
import { EventsModule } from './events/events.module';
import { PrismaModule } from './prisma/prisma.module';
import { HealthController } from './health.controller';
import { AuthModule } from './auth/auth.module';
import { AdminModule } from './admin/admin.module';
import { TicketsModule } from './tickets/tickets.module';
import { CommerceModule } from './commerce/commerce.module';
import { StandsModule } from './stands/stands.module';

@Module({
  imports: [PrismaModule, AuthModule, EventsModule, AdminModule, TicketsModule, CommerceModule, StandsModule],
  controllers: [HealthController],
})
export class AppModule {}
