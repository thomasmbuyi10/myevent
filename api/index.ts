import type { IncomingMessage, ServerResponse } from 'node:http';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { createApplication } from '../server/application.js';

let application: Promise<NestExpressApplication> | undefined;

export default async function handler(request: IncomingMessage, response: ServerResponse) {
  try {
    const incomingUrl = new URL(request.url || '/api', 'http://localhost');
    const apiPath = incomingUrl.searchParams.get('path');
    incomingUrl.searchParams.delete('path');
    request.url = `/api${apiPath ? `/${apiPath.replace(/^\/+/, '')}` : ''}${incomingUrl.search}`;

    application ??= createApplication();
    const app = await application;
    const expressHandler = app.getHttpAdapter().getInstance() as (
      request: IncomingMessage,
      response: ServerResponse,
    ) => void;
    expressHandler(request, response);
  } catch {
    if (!response.headersSent) {
      response.statusCode = 503;
      response.setHeader('content-type', 'application/json; charset=utf-8');
      response.end(JSON.stringify({ message: 'API temporairement indisponible.' }));
    }
  }
}
