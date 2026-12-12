import { Module } from '@nestjs/common';
import { TicketsController } from './tickets.controller.js';
import { TicketsService } from './tickets.service.js';
import { AuthModule } from '../auth/auth.module.js';
import { GeniusPayWebhookController } from './geniuspay-webhook.controller.js';

@Module({ imports: [AuthModule], controllers: [TicketsController, GeniusPayWebhookController], providers: [TicketsService] })
export class TicketsModule {}
