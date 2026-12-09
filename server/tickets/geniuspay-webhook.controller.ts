import { Controller, Inject, Post, Req } from '@nestjs/common';
import { TicketsService } from './tickets.service';

type RawWebhookRequest = {
  rawBody?: Buffer;
  headers: Record<string, string | string[] | undefined>;
};

@Controller('webhooks/geniuspay')
export class GeniusPayWebhookController {
  constructor(@Inject(TicketsService) private readonly tickets: TicketsService) {}

  @Post()
  handle(@Req() request: RawWebhookRequest) {
    return this.tickets.handleGeniusPayWebhook(
      request.rawBody,
      this.header(request, 'x-webhook-signature'),
      this.header(request, 'x-webhook-timestamp'),
    );
  }

  private header(request: RawWebhookRequest, key: string) {
    const value = request.headers[key];
    return Array.isArray(value) ? value[0] || '' : value || '';
  }
}
