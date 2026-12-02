/**
 * Base-path-safe URL for a file under public/. Vite exposes the configured base as BASE_URL; when the
 * app is served from a sub-path the leading slash of a literal "/assets/..." would escape it.
 * Guarded so it also works where import.meta.env is absent.
 */
export function assetUrl(path: string): string {
  const base = ((import.meta as unknown as { env?: { BASE_URL?: string } }).env?.BASE_URL || '/').replace(/\/?$/, '/')
  return base + path.replace(/^\/+/, '')
}
