import type { CitySummary, CuratedCity } from '../places';
import { CityNotFoundError, WORLD_CITY_ID, isBetweenCitiesId, normalizeGuideId } from './adapt';
import {
  fetchApiArchitect,
  fetchApiArchitects,
  fetchApiAggregatePlaces,
  fetchApiBetweenCities,
  fetchApiCity,
  fetchApiCitySummaries,
  fetchApiFeaturedArchitects,
  fetchApiPlace,
  fetchApiSearchPlaces,
  type AggregatePlacesQuery,
  type ArchitectDetailResult,
  type ArchitectSummary,
  type SearchArchitectHit,
  type SearchPlaceHit,
  type SearchPlacesQuery,
  type SearchPlacesResult,
  type SinglePlaceResult
} from './apiCities';

export { CityNotFoundError, WORLD_CITY_ID, isBetweenCitiesId, normalizeGuideId };
export type {
  ArchitectDetailResult,
  ArchitectSummary,
  SearchArchitectHit,
  SearchPlacesQuery,
  SearchPlacesResult,
  SinglePlaceResult
};

let summariesRequest: Promise<CitySummary[]> | null = null;
const cityRequests = new Map<string, Promise<CuratedCity>>();
const placeRequests = new Map<string, Promise<SinglePlaceResult>>();
let worldRequest: Promise<CuratedCity> | null = null;

export function loadCitySummaries(): Promise<CitySummary[]> {
  if (!summariesRequest) {
    summariesRequest = fetchApiCitySummaries();
    // A failed request is dropped so the next call retries instead of replaying the error.
    summariesRequest.catch(() => {
      summariesRequest = null;
    });
  }
  return summariesRequest;
}

export function loadCity(cityId: string): Promise<CuratedCity> {
  let request = cityRequests.get(cityId);
  if (!request) {
    request = fetchApiCity(cityId);
    cityRequests.set(cityId, request);
    request.catch(() => cityRequests.delete(cityId));
  }
  return request;
}

/** Between cities guide from GET /api/between-cities — default home screen. */
export function loadWorld(): Promise<CuratedCity> {
  if (!worldRequest) {
    worldRequest = fetchApiBetweenCities();
    worldRequest.catch(() => {
      worldRequest = null;
    });
  }
  return worldRequest;
}

/** Single place hydrate (city guide or `/api/between-cities/places/:placeId`). */
export function loadPlace(cityId: string, placeId: string): Promise<SinglePlaceResult> {
  const key = `${normalizeGuideId(cityId)}:${placeId}`;
  let request = placeRequests.get(key);
  if (!request) {
    request = fetchApiPlace(cityId, placeId);
    placeRequests.set(key, request);
    request.catch(() => placeRequests.delete(key));
  }
  return request;
}

/** Prefer a known guide city when a concrete city is required (not Between cities). */
export function defaultCityId(cities: CitySummary[]) {
  return cities.some((city) => city.id === 'barcelona') ? 'barcelona' : (cities[0]?.id ?? null);
}

/** Server-side global place + bureau search (`GET /api/search/places`). */
export function searchPlaces(query: string, options: SearchPlacesQuery): Promise<SearchPlacesResult> {
  return fetchApiSearchPlaces(query, options);
}

/** Architects mode list (`GET /api/architects`). */
export function loadArchitects(query?: string, signal?: AbortSignal): Promise<ArchitectSummary[]> {
  return fetchApiArchitects(query, signal);
}

/** Curated Top-10 bureau picker. */
export function loadFeaturedArchitects(signal?: AbortSignal): Promise<ArchitectSummary[]> {
  return fetchApiFeaturedArchitects(signal);
}

/**
 * Load every global project page for the active bureau filter.
 * The API caps pages at 100; this keeps the map and list complete.
 */
export async function loadAggregatePlaces(
  query: Omit<AggregatePlacesQuery, 'cursor' | 'limit'>
): Promise<{
  hits: SearchPlaceHit[];
  total: number;
}> {
  const hits: SearchPlaceHit[] = [];
  let cursor: string | null = null;
  let total = 0;
  do {
    const page = await fetchApiAggregatePlaces({ ...query, cursor, limit: 100 });
    hits.push(...page.hits);
    total = page.total;
    cursor = page.nextCursor;
  } while (cursor && !query.signal?.aborted);
  return { hits, total };
}

/** Projects for one architect (`GET /api/architects/:id`). */
export function loadArchitect(id: string, signal?: AbortSignal): Promise<ArchitectDetailResult> {
  return fetchApiArchitect(id, signal);
}
