import type { PlacePhoto } from '../places';
import type { GlobalPlaceHit } from './globalPlaceSearch';

/** Architect / studio card from `GET /api/architects` (+ projects after `GET /api/architects/:id`). */
export type ArchitectCollection = {
  id: string;
  name: string;
  projectCount: number;
  cover?: PlacePhoto;
  /** Empty until the architect detail endpoint resolves. */
  projects: GlobalPlaceHit[];
};

export function foldArchitectName(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Best catalog match for a place.architect string (exact, then contains). */
export function matchArchitectCollection(
  catalog: ArchitectCollection[],
  rawName: string
): ArchitectCollection | null {
  const needle = foldArchitectName(rawName);
  if (!needle || !catalog.length) return null;
  const exact = catalog.find((entry) => foldArchitectName(entry.name) === needle);
  if (exact) return exact;
  const contained = catalog.filter(
    (entry) =>
      foldArchitectName(entry.name).includes(needle) || needle.includes(foldArchitectName(entry.name))
  );
  if (contained.length === 1) return contained[0]!;
  // Prefer the longest name among contains (more specific bureau credit).
  if (contained.length > 1) {
    return [...contained].sort((a, b) => b.name.length - a.name.length)[0]!;
  }
  return null;
}
