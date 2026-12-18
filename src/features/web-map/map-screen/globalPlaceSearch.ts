import { WORLD_CITY_ID } from '../data/cityData';
import type { SearchArchitectHit } from '../data/apiCities';
import type { CuratedCity, CuratedPlace } from '../places';

export type GlobalPlaceHit = {
  key: string;
  city: CuratedCity;
  place: CuratedPlace;
  /** Display city for Architects / between-cities rows (e.g. "Alexandria"), not "Between cities". */
  locationLabel?: string | null;
};

export type GlobalSearchGroup = {
  kind: 'current' | 'cities' | 'world' | 'similar';
  label: string;
  hits: GlobalPlaceHit[];
};

export type GlobalSearchArchitect = SearchArchitectHit;

export type GlobalPlaceSearchResult = {
  status: 'results' | 'similar' | 'empty';
  hits: GlobalPlaceHit[];
  groups: GlobalSearchGroup[];
  /** Matching bureaus from `/api/search/places` (ranked by city / viewport). */
  architects: GlobalSearchArchitect[];
};

function currentCityLabel(currentCityId: string, currentCityName: string) {
  return currentCityId === WORLD_CITY_ID ? 'Between cities' : `In ${currentCityName}`;
}

/** Rebuild place groups for a committed hit list (same labels as the API). */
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
