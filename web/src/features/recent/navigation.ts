// Route changes go through location.hash; the app shell opens or closes the model that the route names.

/** The served model id the current hash names, or null. */
export function routeModelId(hash: string = window.location.hash): string | null {
  const m = /^#?\/m\/([^/?#]+)\/?$/.exec(hash);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]);
  } catch {
    return null;
  }
}

export function isHomeHash(hash: string = window.location.hash): boolean {
  return hash === '' || hash === '#' || hash === '#/';
}

export function openRoute(id: string): void {
  window.location.hash = `#/m/${encodeURIComponent(id)}`;
}

export function goHome(): void {
  if (!isHomeHash()) window.location.hash = '#/';
}

/** Opens a model without leaving the start page in the history (the single-model bundle). */
export function replaceWithModel(id: string): void {
  window.location.replace(`#/m/${encodeURIComponent(id)}`);
}
