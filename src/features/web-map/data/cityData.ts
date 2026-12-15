import type { CitySummary, CuratedCity } from '../places';
import { CityNotFoundError, WORLD_CITY_ID } from './adapt';
import {
  fetchApiArchitect,
  fetchApiArchitects,
  fetchApiCity,
  fetchApiCitySummaries,
  fetchApiPlace,
  fetchApiSearchPlaces,
  fetchApiWorld,
  type ArchitectDetailResult,
  type ArchitectSummary,
  type SearchPlacesResult,
  type SinglePlaceResult
} from './apiCities';

export { CityNotFoundError, WORLD_CITY_ID };
export type { ArchitectDetailResult, ArchitectSummary, SearchPlacesResult, SinglePlaceResult };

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

/** Beyond cities guide from GET /api/world. Not wired into the city UI yet. */
export function loadWorld(): Promise<CuratedCity> {
  if (!worldRequest) {
    worldRequest = fetchApiWorld();
    worldRequest.catch(() => {
      worldRequest = null;
    });
  }
  return worldRequest;
}

/** Single place hydrate (`GET /api/cities/:id/places/:placeId` or `/api/world/places/:placeId`). */
export function loadPlace(cityId: string, placeId: string): Promise<SinglePlaceResult> {
  const key = `${cityId}:${placeId}`;
  let request = placeRequests.get(key);
  if (!request) {
    request = fetchApiPlace(cityId, placeId);
    placeRequests.set(key, request);
    request.catch(() => placeRequests.delete(key));
  }
  return request;
}

export function defaultCityId(cities: CitySummary[]) {
  return cities.some((city) => city.id === 'barcelona') ? 'barcelona' : (cities[0]?.id ?? null);
}

/** Server-side global place search (`GET /api/search/places`). */
export function searchPlaces(query: string, cityId: string, signal?: AbortSignal): Promise<SearchPlacesResult> {
  return fetchApiSearchPlaces(query, cityId, signal);
}

/** Architects mode list (`GET /api/architects`). */
export function loadArchitects(query?: string, signal?: AbortSignal): Promise<ArchitectSummary[]> {
  return fetchApiArchitects(query, signal);
}

/** Projects for one architect (`GET /api/architects/:id`). */
export function loadArchitect(id: string, signal?: AbortSignal): Promise<ArchitectDetailResult> {
  return fetchApiArchitect(id, signal);
}
