import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module.js';
import { StandsController, OrganizerStandsController } from './stands.controller.js';
import { StandsService } from './stands.service.js';

@Module({ imports: [AuthModule], controllers: [StandsController, OrganizerStandsController], providers: [StandsService] })
export class StandsModule {}
