import { Module } from '@nestjs/common';
import { TicketsController } from './tickets.controller';
import { TicketsService } from './tickets.service';
import { AuthModule } from '../auth/auth.module';
import { GeniusPayWebhookController } from './geniuspay-webhook.controller';

@Module({ imports: [AuthModule], controllers: [TicketsController, GeniusPayWebhookController], providers: [TicketsService] })
export class TicketsModule {}
