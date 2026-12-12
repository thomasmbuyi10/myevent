import { Controller, Get, Inject, NotFoundException, Param } from '@nestjs/common';
import { EventsService } from './events.service.js';

@Controller('events')
export class EventsController {
  constructor(@Inject(EventsService) private readonly events: EventsService) {}

  @Get()
  list() {
    return this.events.listPublished();
  }

  @Get(':id')
  async get(@Param('id') id: string) {
    const event = await this.events.getPublished(id);
    if (!event) throw new NotFoundException('Événement introuvable.');
    return event;
  }
}
