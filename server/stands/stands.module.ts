import { Module } from '@nestjs/common';
import { AuthModule } from '../auth/auth.module';
import { StandsController, OrganizerStandsController } from './stands.controller';
import { StandsService } from './stands.service';

@Module({ imports: [AuthModule], controllers: [StandsController, OrganizerStandsController], providers: [StandsService] })
export class StandsModule {}
