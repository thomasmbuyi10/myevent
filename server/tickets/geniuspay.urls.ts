import { ServiceUnavailableException } from '@nestjs/common';

function unquote(value: string | undefined) {
  const trimmed = value?.trim() || '';
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

export function resolveGeniusPayAppOrigin(env: NodeJS.ProcessEnv = process.env) {
  const production = env.VERCEL_ENV === 'production' || env.NODE_ENV === 'production';
  const vercelProductionHost = unquote(env.VERCEL_PROJECT_PRODUCTION_URL);
  const vercelDeploymentHost = unquote(env.VERCEL_URL);
  const candidates = [
    unquote(env.APP_URL),
    unquote(env.WEB_ORIGIN?.split(',')[0]),
    vercelProductionHost ? `https://${vercelProductionHost.replace(/^https?:\/\//i, '')}` : '',
    vercelDeploymentHost ? `https://${vercelDeploymentHost.replace(/^https?:\/\//i, '')}` : '',
  ].filter(Boolean);

  for (const candidate of candidates) {
    const withScheme = /^[a-z][a-z\d+.-]*:\/\//i.test(candidate)
      ? candidate
      : `${production ? 'https' : 'http'}://${candidate}`;
    try {
      const url = new URL(withScheme);
      if (!['https:', 'http:'].includes(url.protocol) || !url.hostname) continue;
      if (production && url.protocol !== 'https:') continue;
      if (url.username || url.password) continue;
      return url.origin;
    } catch {
      // Try the next server-side origin; malformed APP_URL must not reach GeniusPay.
    }
  }

  if (production) throw new ServiceUnavailableException('Configure APP_URL avec l’origine HTTPS publique de myEvent pour les retours GeniusPay.');
  return 'http://localhost:5173';
}

export function buildGeniusPayReturnUrl(origin: string, paymentId: string) {
  const url = new URL('/', origin);
  url.searchParams.set('wallet_payment', paymentId);
  return url.toString();
}
