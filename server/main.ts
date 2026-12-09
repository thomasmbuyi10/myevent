import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';

async function bootstrap() {
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.setGlobalPrefix('api');
  const webOrigins = (process.env.WEB_ORIGIN || 'http://localhost:5173,http://127.0.0.1:5173').split(',').map((origin) => origin.trim()).filter(Boolean);
  app.enableCors({ origin: webOrigins });
  const port = Number(process.env.API_PORT || 3000);
  await app.listen(port);
}

void bootstrap();
