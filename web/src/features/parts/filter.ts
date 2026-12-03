/** More parts than this: the list scrolls on its own and gets a text filter. */
export const FILTER_THRESHOLD = 30;

/** Case-insensitive match of the filter text against a part's label or id. */
export function matchesFilter(label: string, id: string, filter: string): boolean {
  const f = filter.trim().toLowerCase();
  return f === '' || label.toLowerCase().includes(f) || id.toLowerCase().includes(f);
}
