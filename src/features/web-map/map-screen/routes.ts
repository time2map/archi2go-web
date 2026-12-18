import { normalizeGuideId, WORLD_CITY_ID_LEGACY } from '../data/adapt';
import { CITY_STORAGE_KEY } from './config';

export function cityPath(cityId: string) {
  return `/${normalizeGuideId(cityId)}`;
}

export function placePath(cityId: string, placeId: string) {
  return `${cityPath(cityId)}/${placeId}`;
}

export type ArchitectsRoute = {
  open: boolean;
  architectId: string | null;
};

/** Architects mode lives in the query: `?architects=1` or `?architect=<id>`. */
export function readArchitectsRoute(search = window.location.search): ArchitectsRoute {
  const params = new URLSearchParams(search);
  const architectId = params.get('architect');
  if (architectId) return { open: true, architectId };
  if (params.has('architects')) return { open: true, architectId: null };
  return { open: false, architectId: null };
}

/** Append or strip Architects query params on a path (pathname or path+existing search). */
export function withArchitectsQuery(path: string, session: ArchitectsRoute): string {
  const url = new URL(path, window.location.origin);
  url.searchParams.delete('architects');
  url.searchParams.delete('architect');
  if (session.open && session.architectId) {
    url.searchParams.set('architect', session.architectId);
  } else if (session.open) {
    url.searchParams.set('architects', '1');
  }
  const search = url.searchParams.toString();
  return `${url.pathname}${search ? `?${search}` : ''}${url.hash}`;
}

function resolveGuideId(raw: string | null, cityIds: readonly string[]) {
  if (!raw) return null;
  const normalized = normalizeGuideId(raw);
  if (cityIds.includes(normalized) || raw === WORLD_CITY_ID_LEGACY) return normalized;
  if (cityIds.includes(raw)) return raw;
  return null;
}

/** The city the URL or the last visit points at, before the city list is known. */
export function requestedCityId() {
  const raw =
    window.location.pathname.split('/').filter(Boolean)[0] ?? localStorage.getItem(CITY_STORAGE_KEY);
  return raw ? normalizeGuideId(raw) : null;
}

/** The place id is not checked here: it needs the city's places, which may still be loading. */
export function parseRoute(cityIds: readonly string[], fallbackCityId: string) {
  const segments = window.location.pathname.split('/').filter(Boolean);
  const routeCityId = resolveGuideId(segments[0] ?? null, cityIds);
  const savedCityId = resolveGuideId(localStorage.getItem(CITY_STORAGE_KEY), cityIds);
  const cityId = routeCityId ?? savedCityId ?? fallbackCityId;
  return {
    cityId,
    placeId: routeCityId ? (segments[1] ?? null) : null,
    architects: readArchitectsRoute()
  };
}
