const DEFAULT_BASE_URL: string =
  typeof import.meta !== 'undefined' && import.meta.env?.BASE_URL
    ? import.meta.env.BASE_URL
    : '/';

/**
 * Résout une URL d'asset statique (ex. `/assets/logo-uu.jpg`) en tenant compte
 * du `BASE_URL` Vite (`/` en dev/Cloudflare, `./` pour le build autonome `deploy/wamp/`).
 * Préserve intactes les URLs externes (`http(s)://`), `data:` et `blob:`.
 */
export function resolveAssetUrl(
  url: string | null | undefined,
  baseUrl?: string
): string {
  const raw = (url ?? '').trim();
  if (!raw) return '';
  if (/^(?:https?:|data:|blob:|mailto:|tel:)/i.test(raw)) return raw;

  const effectiveBase = baseUrl ?? DEFAULT_BASE_URL;
  const normalizedBase = effectiveBase.endsWith('/')
    ? effectiveBase
    : `${effectiveBase}/`;

  if (raw.startsWith('/assets/')) {
    return `${normalizedBase}${raw.slice(1)}`;
  }
  if (raw.startsWith('./assets/')) {
    return `${normalizedBase}${raw.slice(2)}`;
  }
  return raw;
}
