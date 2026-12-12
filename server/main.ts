import 'reflect-metadata';
import { createApplication } from './application';

async function bootstrap() {
  const app = await createApplication();
  const port = Number(process.env.API_PORT || 3000);
  await app.listen(port);
}

void bootstrap();
