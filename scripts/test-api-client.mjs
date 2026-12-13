import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveApiBase } from '../src/api-base.ts';
import { readApiJson } from '../src/api-json.ts';

const origin = 'https://myevent-topaz.vercel.app';

test('API base strips accidental wrapping quotes from deployment variables', () => {
  assert.equal(resolveApiBase('"https://myevent-topaz.vercel.app"', true, origin), origin);
  assert.equal(resolveApiBase("'https://myevent-topaz.vercel.app/'", true, origin), origin);
});

test('production API stays on the app origin and removes a trailing /api', () => {
  assert.equal(resolveApiBase('https://other.example/api', true, origin), origin);
  assert.equal(resolveApiBase(`${origin}/api/`, true, origin), origin);
});

test('local API defaults to the local backend', () => {
  assert.equal(resolveApiBase(undefined, false, 'http://localhost:5173'), 'http://localhost:3000');
});

test('JSON helper returns a clear error for an HTML 404 response', async () => {
  const response = new Response('The page could not be found', { status: 404, headers: { 'content-type': 'text/html' } });
  await assert.rejects(readApiJson(response, 'connexion'), /service connexion est introuvable \(HTTP 404\)/);
});

test('JSON helper exposes a normal API validation message', async () => {
  const response = new Response(JSON.stringify({ message: ['Adresse invalide.', 'Réessaie.'] }), {
    status: 400,
    headers: { 'content-type': 'application/json' },
  });
  await assert.rejects(readApiJson(response, 'inscription'), /Adresse invalide\. Réessaie\./);
});
