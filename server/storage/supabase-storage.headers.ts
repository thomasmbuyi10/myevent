export function supabaseStorageApiHeaders(apiKey: string, json = false): Record<string, string> {
  return {
    apikey: apiKey,
    // New Supabase secret API keys are not JWTs; only legacy service_role keys belong in Authorization.
    ...(!apiKey.startsWith('sb_secret_') ? { Authorization: `Bearer ${apiKey}` } : {}),
    ...(json ? { 'Content-Type': 'application/json' } : {}),
  };
}
