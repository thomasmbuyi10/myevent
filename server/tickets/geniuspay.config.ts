import { ServiceUnavailableException } from '@nestjs/common';

export type GeniusPayMode = 'sandbox' | 'live';

export function resolveGeniusPayConfig(env: NodeJS.ProcessEnv = process.env) {
  const apiKey = env.GENIUSPAY_API_KEY?.trim() || '';
  const apiSecret = env.GENIUSPAY_API_SECRET?.trim() || '';
  const webhookSecret = env.GENIUSPAY_WEBHOOK_SECRET?.trim() || '';
  const configuredValue = env.GENIUSPAY_ENVIRONMENT?.trim().toLowerCase() || '';
  const configuredMode = configuredValue === 'production' ? 'live' : configuredValue;
  const keyMode = apiKey.startsWith('pk_live_') ? 'live' : apiKey.startsWith('pk_sandbox_') ? 'sandbox' : null;
  const secretMode = apiSecret.startsWith('sk_live_') ? 'live' : apiSecret.startsWith('sk_sandbox_') ? 'sandbox' : null;

  if (configuredMode && configuredMode !== 'live' && configuredMode !== 'sandbox') {
    throw new ServiceUnavailableException('Le mode GeniusPay doit être live ou sandbox.');
  }
  if ((apiKey && !keyMode) || (apiSecret && !secretMode)) {
    throw new ServiceUnavailableException('Le format de la clé publique ou secrète GeniusPay est invalide.');
  }
  if (keyMode && secretMode && keyMode !== secretMode) {
    throw new ServiceUnavailableException('Les clés GeniusPay viennent de modes différents. Utilise les deux clés live ou les deux clés sandbox du même compte.');
  }

  const credentialMode: GeniusPayMode | null = keyMode ?? secretMode;
  // The actual credential prefixes are authoritative. This repairs stale GENIUSPAY_ENVIRONMENT=sandbox values in production.
  const mode: GeniusPayMode = credentialMode ?? ((configuredMode as GeniusPayMode | '') || (env.VERCEL_ENV === 'production' ? 'live' : 'sandbox'));
  const hasCredentials = Boolean(apiKey && apiSecret && webhookSecret);

  if (env.VERCEL_ENV === 'production' && credentialMode === 'sandbox') {
    throw new ServiceUnavailableException('Les clés sandbox GeniusPay ne peuvent pas servir aux paiements publics en production.');
  }
  if (env.VERCEL_ENV !== 'production' && credentialMode === 'live' && env.GENIUSPAY_ALLOW_LIVE_NON_PRODUCTION !== 'true') {
    throw new ServiceUnavailableException('Les clés live GeniusPay sont désactivées hors production pour éviter tout débit réel en test local.');
  }

  const configuredBaseUrl = env.GENIUSPAY_BASE_URL || env.GENIUSPAY_API_URL || 'https://geniuspay.ci/api/v1/merchant';
  let baseUrl: string;
  try {
    const url = new URL(configuredBaseUrl);
    if (url.protocol !== 'https:' || url.hostname !== 'geniuspay.ci') throw new Error('unsupported host');
    baseUrl = url.toString().replace(/\/(payments)?\/$/, '').replace(/\/payments$/, '');
  } catch {
    throw new ServiceUnavailableException('L’adresse API GeniusPay doit être l’URL HTTPS officielle https://geniuspay.ci/api/v1/merchant.');
  }

  const currency = env.GENIUSPAY_CURRENCY?.trim().toUpperCase() || 'CDF';
  const supportedCurrencies = ['XOF', 'XAF', 'CDF', 'USD', 'KES', 'RWF', 'SLE', 'UGX', 'ZMW'];
  if (!supportedCurrencies.includes(currency)) {
    throw new ServiceUnavailableException(`La devise GeniusPay « ${currency} » n’est pas reconnue. Utilise une devise prise en charge par GeniusPay.`);
  }

  return {
    apiKey,
    apiSecret,
    webhookSecret,
    mode,
    credentialMode,
    configuredMode: configuredMode as GeniusPayMode | '',
    baseUrl,
    currency,
    hasCredentials,
  };
}

export function normalizeGeniusPayMode(value?: string | null): GeniusPayMode | null {
  const normalized = value?.trim().toLowerCase();
  if (normalized === 'production') return 'live';
  return normalized === 'live' || normalized === 'sandbox' ? normalized : null;
}
