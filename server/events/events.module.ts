import { Module } from '@nestjs/common';
import { EventsController } from './events.controller';
import { EventsService } from './events.service';
import { OrganizerEventsController } from './organizer-events.controller';
import { AdminEventsController } from './admin-events.controller';
import { RolesGuard } from '../auth/roles.guard';
import { AuthModule } from '../auth/auth.module';

@Module({
  controllers: [EventsController, OrganizerEventsController, AdminEventsController],
  imports: [AuthModule],
  providers: [EventsService, RolesGuard],
})
export class EventsModule {}
