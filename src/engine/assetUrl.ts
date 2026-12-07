/** A /public path under the site's base, so the art also loads when the game is hosted in a subfolder (GitHub Pages). */
export function assetUrl(path: string): string {
  const base = import.meta.env?.BASE_URL || '/'; // undefined outside Vite (tests)
  return path.startsWith('/') ? base.replace(/\/$/, '') + path : path;
}
