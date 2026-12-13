type ApiErrorPayload = {
  message?: unknown;
  error?: unknown;
};

function errorMessage(payload: unknown) {
  if (!payload || typeof payload !== 'object') return '';
  const record = payload as ApiErrorPayload;
  const value = record.message ?? record.error;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === 'string').join(' ');
  if (value && typeof value === 'object' && 'message' in value && typeof value.message === 'string') return value.message;
  return '';
}

export async function readApiJson<T>(response: Response, action: string): Promise<T> {
  const body = await response.text();
  let payload: unknown;
  try {
    payload = JSON.parse(body);
  } catch {
    if (response.status === 404) {
      throw new Error(`Le service ${action} est introuvable (HTTP 404). Ferme puis rouvre myEvent pour charger la version à jour.`);
    }
    const contentType = response.headers.get('content-type') || '';
    const format = contentType.includes('text/html') ? 'une page HTML' : 'une réponse illisible';
    throw new Error(`Le serveur ${action} a renvoyé ${format} au lieu de JSON (HTTP ${response.status}). Réessaie après avoir actualisé myEvent.`);
  }
  if (!response.ok) throw new Error(errorMessage(payload) || `Le service ${action} a répondu avec l’erreur HTTP ${response.status}.`);
  return payload as T;
}
