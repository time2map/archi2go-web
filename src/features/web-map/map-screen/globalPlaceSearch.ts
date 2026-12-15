import { WORLD_CITY_ID } from '../data/cityData';
import type { CuratedCity, CuratedPlace } from '../places';

export type GlobalPlaceHit = {
  key: string;
  city: CuratedCity;
  place: CuratedPlace;
  /** Display city for Architects / world rows (e.g. "Alexandria"), not "Between cities". */
  locationLabel?: string | null;
};

export type GlobalSearchGroup = {
  kind: 'current' | 'cities' | 'world' | 'similar';
  label: string;
  hits: GlobalPlaceHit[];
};

export type GlobalPlaceSearchResult = {
  status: 'results' | 'similar' | 'empty';
  hits: GlobalPlaceHit[];
  groups: GlobalSearchGroup[];
};

const MAX_RESULTS = 60;
const MAX_SIMILAR = 8;

function fold(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

function distance(a: string, b: string) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index);
  const current = new Array<number>(b.length + 1);
  for (let i = 1; i <= a.length; i += 1) {
    current[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      current[j] = Math.min(current[j - 1] + 1, previous[j] + 1, previous[j - 1] + cost);
    }
    previous = current.slice();
  }
  return previous[b.length];
}

function titleScore(title: string, query: string) {
  const folded = fold(title);
  if (folded === query) return 0;
  if (folded.startsWith(query)) return 1;
  if (folded.split(' ').some((word) => word.startsWith(query))) return 2;
  if (folded.includes(query)) return 3;
  return null;
}

function asHit(city: CuratedCity, place: CuratedPlace): GlobalPlaceHit {
  return { key: `${city.id}:${place.id}`, city, place };
}

function currentCityLabel(currentCityId: string, currentCityName: string) {
  return currentCityId === WORLD_CITY_ID ? 'Between cities' : `In ${currentCityName}`;
}

export function groupHits(
  hits: GlobalPlaceHit[],
  currentCityId: string,
  currentCityName: string,
  similar = false
): GlobalSearchGroup[] {
  if (similar) return hits.length ? [{ kind: 'similar', label: 'Similar names', hits }] : [];
  const current = hits.filter((hit) => hit.city.id === currentCityId);
  const cities = hits.filter((hit) => hit.city.id !== currentCityId && hit.city.id !== WORLD_CITY_ID);
  const world = hits.filter((hit) => hit.city.id === WORLD_CITY_ID);
  return [
    { kind: 'current' as const, label: currentCityLabel(currentCityId, currentCityName), hits: current },
    { kind: 'cities' as const, label: 'Other cities', hits: cities },
    { kind: 'world' as const, label: 'Between cities', hits: world }
  ].filter((group) => group.hits.length);
}

export function searchGlobalPlaces(
  guides: CuratedCity[],
  rawQuery: string,
  currentCityId: string,
  currentCityName: string
): GlobalPlaceSearchResult {
  const query = fold(rawQuery);
  if (!query) return { status: 'empty', hits: [], groups: [] };

  const ranked = guides.flatMap((city) =>
    city.places.flatMap((place) => {
      const titleMatch = titleScore(place.title, query);
      const architectMatch = place.architect ? titleScore(place.architect, query) : null;
      // Prefer title hits; architect matches still surface places like “Carlo Scarpa”.
      const score =
        titleMatch === null
          ? architectMatch === null
            ? null
            : architectMatch + 4
          : architectMatch === null
            ? titleMatch
            : Math.min(titleMatch, architectMatch + 4);
      return score === null ? [] : [{ hit: asHit(city, place), score }];
    })
  );
  const cityRank = (cityId: string) => {
    if (cityId === currentCityId) return 0;
    // Between-cities matches always come last among equal text scores.
    if (cityId === WORLD_CITY_ID) return 2;
    return 1;
  };
  ranked.sort(
    (a, b) =>
      a.score - b.score ||
      cityRank(a.hit.city.id) - cityRank(b.hit.city.id) ||
      a.hit.place.title.localeCompare(b.hit.place.title)
  );
  const hits = ranked.slice(0, MAX_RESULTS).map((entry) => entry.hit);
  if (hits.length) return { status: 'results', hits, groups: groupHits(hits, currentCityId, currentCityName) };

  if (query.length >= 3) {
    const similar = guides
      .flatMap((city) =>
        city.places.map((place) => {
          const title = fold(place.title);
          const score = 1 - distance(title, query) / Math.max(title.length, query.length);
          return { hit: asHit(city, place), score };
        })
      )
      .filter((entry) => entry.score >= 0.58)
      .sort((a, b) => {
        const cityRank = (cityId: string) => {
          if (cityId === currentCityId) return 0;
          if (cityId === WORLD_CITY_ID) return 2;
          return 1;
        };
        return b.score - a.score || cityRank(a.hit.city.id) - cityRank(b.hit.city.id);
      })
      .slice(0, MAX_SIMILAR)
      .map((entry) => entry.hit);
    if (similar.length)
      return {
        status: 'similar',
        hits: similar,
        groups: groupHits(similar, currentCityId, currentCityName, true)
      };
  }

  return { status: 'empty', hits: [], groups: [] };
}
