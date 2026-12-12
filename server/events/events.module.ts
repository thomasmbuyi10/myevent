import { Module } from '@nestjs/common';
import { EventsController } from './events.controller.js';
import { EventsService } from './events.service.js';
import { OrganizerEventsController } from './organizer-events.controller.js';
import { AdminEventsController } from './admin-events.controller.js';
import { RolesGuard } from '../auth/roles.guard.js';
import { AuthModule } from '../auth/auth.module.js';
import { SupabaseStorageService } from '../storage/supabase-storage.service.js';

@Module({
  controllers: [EventsController, OrganizerEventsController, AdminEventsController],
  imports: [AuthModule],
  providers: [EventsService, RolesGuard, SupabaseStorageService],
})
export class EventsModule {}
