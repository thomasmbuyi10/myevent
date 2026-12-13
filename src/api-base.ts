export function resolveApiBase(configuredValue: string | undefined, production: boolean, pageOrigin: string) {
  const fallback = production ? pageOrigin.replace(/\/+$/, '') : 'http://localhost:3000';
  let candidate = configuredValue?.trim() || '';
  if ((candidate.startsWith('"') && candidate.endsWith('"')) || (candidate.startsWith("'") && candidate.endsWith("'"))) {
    candidate = candidate.slice(1, -1).trim();
  }
  if (!candidate) return fallback;

  try {
    const pageUrl = new URL(pageOrigin);
    const configuredUrl = new URL(candidate, pageUrl.origin);
    if (production && configuredUrl.origin !== pageUrl.origin) return fallback;
    const pathname = configuredUrl.pathname.replace(/\/api\/?$/i, '').replace(/\/+$/, '');
    return `${configuredUrl.origin}${pathname}`;
  } catch {
    return fallback;
  }
}
