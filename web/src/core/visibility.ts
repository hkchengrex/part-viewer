// Whether a part is drawn (contracts section 10): the resolver says it is visible, and, while a part is
// isolated, it is the isolated one, else it is not hidden. Isolating a hidden part shows it: isolation is
// the explicit request to see that one part.

import type { ResolvedPart } from '@shared/types';

export function isPartDrawn(partId: string, resolved: ResolvedPart | undefined, hidden: ReadonlySet<string>, isolated: string | null): boolean {
  if (resolved && !resolved.visible) return false;
  if (isolated !== null) return isolated === partId;
  return !hidden.has(partId);
}
