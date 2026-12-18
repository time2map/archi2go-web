import { env } from '@shared/config/env';
import type { CitySummary, CuratedCity, CuratedPlace, PlaceGeometry, PlaceGeometryKind } from '../places';
import {
  CityNotFoundError,
  WORLD_CITY_ID,
  isBetweenCitiesId,
  normalizeGuideId,
  adaptPhoto,
  buildCity,
  buildPlace,
  cityArt,
  cityCountry,
  type ContentPhoto,
  type ContentSource
} from './adapt';

export { WORLD_CITY_ID, isBetweenCitiesId, normalizeGuideId };

type ApiMarker = {
  lat: number;
  lng: number;
  kind: 'point' | 'area' | 'line';
  name: string | null;
  approximate: boolean;
};

type ApiPoint = {
  lat: number;
  lng: number;
  name?: string | null;
};

type ApiShapeGeometry = {
  type: string;
  coordinates: unknown;
};

type ApiShape = {
  name?: string | null;
  kind: 'line' | 'area' | 'point';
  lat?: number;
  lng?: number;
  geometry?: ApiShapeGeometry | null;
};

type ApiPhoto = ContentPhoto & {
  source?: 'commons' | 'flickr' | 'unsplash';
  nonCommercial?: boolean;
  flickr?: string;
  unsplash?: string;
};

type ApiCitySummary = {
  id: string;
  name: string;
  updated: string;
  places: number;
  bbox: [west: number, south: number, east: number, north: number] | null;
  cover?: (ApiPhoto & { placeId?: string; placeTitle?: string }) | null;
};

type ApiArchitectCredit = {
  id: string;
  name: string;
};

type ApiPlace = {
  id: string;
  rank: number;
  votes: number;
  title: string;
  architect?: string | null;
  /** Split credits with catalog ids — preferred over parsing `architect` byline. */
  architects?: ApiArchitectCredit[] | null;
  year?: string | null;
  area?: string | null;
  group?: string | null;
  sources?: string[];
  why?: string | null;
  note?: string | null;
  marker?: ApiMarker | null;
  markers?: (ApiMarker | null)[];
  points?: (ApiPoint | null)[];
  shapes?: (ApiShape | null)[];
  photos?: ApiPhoto[];
};

type ApiCityPlaces = {
  city: ApiCitySummary;
  sources: Record<string, ContentSource>;
  places: ApiPlace[];
};

type ApiBetweenCitiesPlaces = {
  betweenCities: ApiCitySummary; // id: 'between-cities'
  sources: Record<string, ContentSource>;
  places: ApiPlace[]; // group: 'architecture' | 'tourism' | 'walk'
};

// The backend doesn't allow CORS from localhost: in dev Vite proxies /api to the same backend.
const API_BASE = import.meta.env.DEV ? '' : (env.archi2goBackUrl || 'https://api.archi2go.com').replace(/\/+$/, '');

async function getJson<T>(path: string, notFound?: () => Error): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, { headers: { Accept: 'application/json' } });
  if (response.status === 404 && notFound) throw notFound();
  if (!response.ok) throw new Error(`${path} responded with ${response.status}`);
  return (await response.json()) as T;
}

function isFiniteLngLat(lng: unknown, lat: unknown): lng is number {
  return typeof lng === 'number' && typeof lat === 'number' && Number.isFinite(lng) && Number.isFinite(lat);
}

function walkCoords(node: unknown, visit: (lng: number, lat: number) => void) {
  if (!Array.isArray(node) || node.length === 0) return;
  if (typeof node[0] === 'number' && typeof node[1] === 'number') {
    if (isFiniteLngLat(node[0], node[1])) visit(node[0], node[1]);
    return;
  }
  for (const child of node) walkCoords(child, visit);
}

function geometryBoundsCenter(geometry: ApiShapeGeometry): [number, number] | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let count = 0;
  walkCoords(geometry.coordinates, (lng, lat) => {
    count += 1;
    minLng = Math.min(minLng, lng);
    minLat = Math.min(minLat, lat);
    maxLng = Math.max(maxLng, lng);
    maxLat = Math.max(maxLat, lat);
  });
  if (!count) return null;
  return [(minLng + maxLng) / 2, (minLat + maxLat) / 2];
}

function parseDrawableGeometry(geometry: ApiShapeGeometry | null | undefined): PlaceGeometry | null {
  if (!geometry || !geometry.type || geometry.coordinates == null) return null;
  if (
    geometry.type === 'LineString' ||
    geometry.type === 'MultiLineString' ||
    geometry.type === 'Polygon' ||
    geometry.type === 'MultiPolygon'
  ) {
    return geometry as PlaceGeometry;
  }
  return null;
}

function primaryShape(place: ApiPlace): ApiShape | null {
  const shapes = place.shapes?.filter(Boolean) ?? [];
  return (
    shapes.find((shape) => shape && (shape.kind === 'line' || shape.kind === 'area') && parseDrawableGeometry(shape.geometry)) ??
    null
  );
}

function placeLocation(place: ApiPlace): {
  coordinates: [number, number] | null;
  geometryKind: PlaceGeometryKind;
  geometry?: PlaceGeometry;
} {
  const shape = primaryShape(place);
  const geometry = shape ? parseDrawableGeometry(shape.geometry) : null;
  if (shape && geometry) {
    const fromShape =
      isFiniteLngLat(shape.lng, shape.lat) ? ([shape.lng, shape.lat] as [number, number]) : geometryBoundsCenter(shape.geometry!);
    return {
      coordinates: fromShape,
      geometryKind: shape.kind === 'area' ? 'area' : 'line',
      geometry
    };
  }

  const marker = place.marker ?? place.markers?.find(Boolean);
  if (marker && isFiniteLngLat(marker.lng, marker.lat)) {
    return { coordinates: [marker.lng, marker.lat], geometryKind: 'point' };
  }

  const point = place.points?.find((item) => item && isFiniteLngLat(item.lng, item.lat));
  if (point) return { coordinates: [point.lng, point.lat], geometryKind: 'point' };

  return { coordinates: null, geometryKind: 'point' };
}

function adaptGuide(
  guide: { id: string; name: string; updated: string; cover?: ApiPhoto | null },
  sources: Record<string, ContentSource>,
  places: ApiPlace[],
  fallbackWhy?: string
): CuratedCity {
  const adapted = places
    .map((place, index) => {
      const location = placeLocation(place);
      return buildPlace(
        {
          ...place,
          coordinates: location.coordinates,
          geometryKind: location.geometryKind,
          geometry: location.geometry
        },
        sources,
        index,
        fallbackWhy
      );
    })
    .filter((place): place is CuratedPlace => place !== null);
  return buildCity(
    {
      id: guide.id,
      name: guide.name,
      updated: guide.updated,
      cover: guide.cover ? adaptPhoto(guide.cover) : undefined
    },
    adapted
  );
}

export async function fetchApiCitySummaries(): Promise<CitySummary[]> {
  const { cities } = await getJson<{ cities: ApiCitySummary[] }>('/api/cities');
  return cities.map((city) => {
    const bbox = city.bbox;
    const center: [number, number] = bbox
      ? [(bbox[0] + bbox[2]) / 2, (bbox[1] + bbox[3]) / 2]
      : [0, 0];
    return {
      id: city.id,
      name: city.name,
      country: cityCountry(city.id),
      updated: city.updated,
      placeCount: city.places,
      cover: city.cover ? adaptPhoto(city.cover) : undefined,
      art: cityArt(city.id),
      center
    };
  });
}

export async function fetchApiCity(cityId: string): Promise<CuratedCity> {
  // Default places payload omits shapes[].geometry; geometry=1 includes drawable line/area coords.
  const data = await getJson<ApiCityPlaces>(
    `/api/cities/${encodeURIComponent(cityId)}/places?geometry=1`,
    () => new CityNotFoundError(cityId)
  );
  // The API already returns places ordered by rank.
  return adaptGuide(data.city, data.sources, data.places);
}

/** Between cities guide — places outside curated city guides (`GET /api/between-cities`). */
export async function fetchApiBetweenCities(): Promise<CuratedCity> {
  const data = await getJson<ApiBetweenCitiesPlaces>(
    '/api/between-cities?geometry=1',
    () => new CityNotFoundError(WORLD_CITY_ID)
  );
  return adaptGuide(
    { ...data.betweenCities, id: WORLD_CITY_ID },
    data.sources,
    data.places,
    'A notable work beyond the city guides.'
  );
}

/** @deprecated Use fetchApiBetweenCities — kept for call-site compatibility. */
export const fetchApiWorld = fetchApiBetweenCities;

type ApiSinglePlace = {
  city: ApiCitySummary;
  sources: Record<string, ContentSource>;
  place: ApiPlace;
};

export type SinglePlaceResult = {
  city: CuratedCity;
  place: CuratedPlace;
};

/** One place with geometry — city guide or `GET /api/between-cities/places/:placeId`. */
export async function fetchApiPlace(cityId: string, placeId: string): Promise<SinglePlaceResult> {
  const guideId = normalizeGuideId(cityId);
  const path = isBetweenCitiesId(guideId)
    ? `/api/between-cities/places/${encodeURIComponent(placeId)}?geometry=1`
    : `/api/cities/${encodeURIComponent(guideId)}/places/${encodeURIComponent(placeId)}?geometry=1`;
  const data = await getJson<ApiSinglePlace>(path, () => new CityNotFoundError(`${guideId}/${placeId}`));
  const citySummary = isBetweenCitiesId(data.city.id)
    ? { ...data.city, id: WORLD_CITY_ID }
    : data.city;
  const fallbackWhy = isBetweenCitiesId(citySummary.id)
    ? 'A notable work beyond the city guides.'
    : undefined;
  const adapted = adaptGuide(citySummary, data.sources, [data.place], fallbackWhy);
  const place = adapted.places[0];
  if (!place) throw new CityNotFoundError(`${guideId}/${placeId}`);
  return {
    city: {
      ...adapted,
      placeCount: typeof data.city.places === 'number' ? data.city.places : adapted.placeCount
    },
    place
  };
}

type ApiSearchCity = {
  id: string;
  name: string;
  country?: string;
};

/** Lightweight hit for the search dropdown — full place loads on select. */
type ApiSearchHit = {
  key: string;
  title: string;
  year?: string | null;
  area?: string | null;
  photo?: ApiPhoto | null;
  city: ApiSearchCity;
};

type ApiSearchGroup = {
  kind: 'current' | 'cities' | 'world' | 'similar';
  label: string;
  hits: ApiSearchHit[];
};

/** Bureau card from `GET /api/search/places` — open with `GET /api/architects/{id}`. */
type ApiSearchArchitect = {
  id: string;
  name: string;
  projectCount: number;
  cityProjectCount: number;
  viewportProjectCount: number;
  cover?: ApiPhoto | null;
};

type ApiSearchPlaces = {
  query: string;
  status: 'results' | 'similar' | 'empty';
  groups: ApiSearchGroup[];
  architects: ApiSearchArchitect[];
};

export type SearchPlaceHit = {
  key: string;
  city: CuratedCity;
  place: CuratedPlace;
};

export type SearchArchitectHit = {
  id: string;
  name: string;
  projectCount: number;
  cityProjectCount: number;
  viewportProjectCount: number;
  cover?: ReturnType<typeof adaptPhoto>;
};

export type SearchPlacesResult = {
  status: 'results' | 'similar' | 'empty';
  hits: SearchPlaceHit[];
  groups: Array<{ kind: ApiSearchGroup['kind']; label: string; hits: SearchPlaceHit[] }>;
  architects: SearchArchitectHit[];
};

/** Options for `GET /api/search/places` (beyond `q`). */
export type SearchPlacesQuery = {
  cityId: string;
  /** Map viewport `west,south,east,north` — ranks places/bureaus on screen first. */
  bbox?: [west: number, south: number, east: number, north: number] | null;
  /** Max bureaus (API default 8; `0` = none). */
  architectsLimit?: number;
  signal?: AbortSignal;
};

const SEARCH_PLACEHOLDER_TONES = ['ochre', 'timber', 'stone', 'garden', 'concrete', 'brick', 'sand', 'red'] as const;

function placeIdFromSearchKey(key: string, cityId: string) {
  const prefix = `${cityId}:`;
  return key.startsWith(prefix) ? key.slice(prefix.length) : key.includes(':') ? key.slice(key.indexOf(':') + 1) : key;
}

/** Dropdown row from the light search payload (no coordinates / sources / geometry). */
function adaptLightSearchHit(hit: ApiSearchHit, index: number): SearchPlaceHit | null {
  if (!hit?.key || !hit.city?.id || !hit.title?.trim()) return null;

  const cityId = hit.city.id;
  const placeId = placeIdFromSearchKey(hit.key, cityId);
  const photo =
    hit.photo && (hit.photo.src || hit.photo.thumb) ? adaptPhoto(hit.photo) : undefined;
  const place: CuratedPlace = {
    id: placeId,
    title: hit.title.trim(),
    type: 'Modern architecture',
    category: 'architecture',
    year: hit.year?.trim() || undefined,
    area: hit.area?.trim() || undefined,
    why: '',
    coordinates: [Number.NaN, Number.NaN],
    geometryKind: 'point',
    placeholderTone: SEARCH_PLACEHOLDER_TONES[index % SEARCH_PLACEHOLDER_TONES.length],
    photo,
    photos: photo ? [photo] : [],
    sources: []
  };

  const normalizedCityId = normalizeGuideId(cityId);
  const city: CuratedCity = {
    id: normalizedCityId,
    name:
      hit.city.name?.trim() ||
      (isBetweenCitiesId(normalizedCityId) ? 'Between cities' : normalizedCityId),
    country: hit.city.country?.trim() || cityCountry(normalizedCityId),
    updated: '',
    placeCount: 1,
    art: cityArt(normalizedCityId),
    center: [Number.NaN, Number.NaN],
    places: [place]
  };

  return { key: `${normalizedCityId}:${placeId}`, city, place };
}

function adaptSearchArchitect(hit: ApiSearchArchitect): SearchArchitectHit | null {
  if (!hit?.id || !hit.name?.trim()) return null;
  return {
    id: hit.id,
    name: hit.name.trim(),
    projectCount: hit.projectCount ?? 0,
    cityProjectCount: hit.cityProjectCount ?? 0,
    viewportProjectCount: hit.viewportProjectCount ?? 0,
    cover: hit.cover && (hit.cover.src || hit.cover.thumb) ? adaptPhoto(hit.cover) : undefined
  };
}

/** Global place + bureau search across city guides + between-cities (`GET /api/search/places`). */
export async function fetchApiSearchPlaces(
  query: string,
  { cityId, bbox, architectsLimit, signal }: SearchPlacesQuery
): Promise<SearchPlacesResult> {
  const q = query.trim();
  if (!q) return { status: 'empty', hits: [], groups: [], architects: [] };

  const params = new URLSearchParams({ q, cityId: normalizeGuideId(cityId) });
  if (bbox && bbox.every((value) => Number.isFinite(value))) {
    params.set('bbox', bbox.map((value) => String(value)).join(','));
  }
  if (architectsLimit !== undefined) params.set('architectsLimit', String(architectsLimit));

  const response = await fetch(`${API_BASE}/api/search/places?${params}`, {
    headers: { Accept: 'application/json' },
    signal
  });
  if (!response.ok) throw new Error(`/api/search/places responded with ${response.status}`);
  const data = (await response.json()) as ApiSearchPlaces;

  const byKey = new Map<string, SearchPlaceHit>();
  let toneIndex = 0;
  const groups = (data.groups ?? [])
    .map((group) => ({
      kind: group.kind,
      label: group.label,
      hits: (group.hits ?? [])
        .map((hit) => {
          const existing = byKey.get(hit.key);
          if (existing) return existing;
          const adapted = adaptLightSearchHit(hit, toneIndex);
          if (!adapted) return null;
          toneIndex += 1;
          byKey.set(adapted.key, adapted);
          return adapted;
        })
        .filter((hit): hit is SearchPlaceHit => Boolean(hit))
    }))
    .filter((group) => group.hits.length);

  const architects = (data.architects ?? [])
    .map(adaptSearchArchitect)
    .filter((hit): hit is SearchArchitectHit => Boolean(hit));

  const hits = [...byKey.values()];
  return {
    status: data.status ?? (hits.length || architects.length ? 'results' : 'empty'),
    hits,
    groups,
    architects
  };
}

type ApiArchitectSummary = {
  id: string;
  name: string;
  projectCount: number;
  cover?: ApiPhoto | null;
};

type ApiArchitectsList = {
  status: 'results' | 'empty';
  architects: ApiArchitectSummary[];
};

type ApiFeaturedArchitects = {
  architects: ApiArchitectSummary[];
};

type ApiAggregatePlace = ApiPlace & {
  city: ApiSearchCity;
};

type ApiAggregatePlaces = {
  places: ApiAggregatePlace[];
  sources: Record<string, ContentSource>;
  total: number;
  nextCursor: string | null;
};

type ApiArchitectProject = {
  key: string;
  title: string;
  year?: string | null;
  photo?: ApiPhoto | null;
  city: { id: string; name: string; country?: string };
  locationLabel?: string | null;
  coordinates?: [number, number] | null;
};

type ApiArchitectDetail = {
  architect: { id: string; name: string; projectCount: number };
  projects: ApiArchitectProject[];
};

export type ArchitectSummary = {
  id: string;
  name: string;
  projectCount: number;
  cover?: ReturnType<typeof adaptPhoto>;
};

export type ArchitectProjectHit = {
  key: string;
  city: CuratedCity;
  place: CuratedPlace;
  locationLabel?: string | null;
};

export type ArchitectDetailResult = {
  architect: ArchitectSummary;
  projects: ArchitectProjectHit[];
};

export type AggregatePlacesQuery = {
  architectIds: string[];
  group?: 'architecture' | 'tourism' | 'walk';
  bbox?: [west: number, south: number, east: number, north: number] | null;
  limit?: number;
  cursor?: string | null;
  signal?: AbortSignal;
};

export type AggregatePlacesResult = {
  hits: SearchPlaceHit[];
  total: number;
  nextCursor: string | null;
};

function adaptArchitectProject(project: ApiArchitectProject, index: number): ArchitectProjectHit | null {
  if (!project?.key || !project.city?.id || !project.title?.trim()) return null;

  const cityId = project.city.id;
  const placeId = placeIdFromSearchKey(project.key, cityId);
  const coords = project.coordinates;
  const hasCoords =
    Array.isArray(coords) &&
    coords.length >= 2 &&
    Number.isFinite(coords[0]) &&
    Number.isFinite(coords[1]);
  const photo =
    project.photo && (project.photo.src || project.photo.thumb) ? adaptPhoto(project.photo) : undefined;
  const locationLabel = project.locationLabel?.trim() || null;

  const place: CuratedPlace = {
    id: placeId,
    title: project.title.trim(),
    type: 'Modern architecture',
    category: 'architecture',
    year: project.year?.trim() || undefined,
    area: locationLabel || undefined,
    why: '',
    coordinates: hasCoords ? [coords![0], coords![1]] : [Number.NaN, Number.NaN],
    geometryKind: 'point',
    placeholderTone: SEARCH_PLACEHOLDER_TONES[index % SEARCH_PLACEHOLDER_TONES.length],
    photo,
    photos: photo ? [photo] : [],
    sources: []
  };

  const normalizedCityId = normalizeGuideId(cityId);
  const city: CuratedCity = {
    id: normalizedCityId,
    name:
      project.city.name?.trim() ||
      (isBetweenCitiesId(normalizedCityId) ? 'Between cities' : normalizedCityId),
    country: project.city.country?.trim() || cityCountry(normalizedCityId),
    updated: '',
    placeCount: 1,
    art: cityArt(normalizedCityId),
    center: hasCoords ? [coords![0], coords![1]] : [Number.NaN, Number.NaN],
    places: [place]
  };

  return { key: project.key, city, place, locationLabel };
}

/** Architect / studio cards for the Architects mode list (`GET /api/architects`). */
export async function fetchApiArchitects(query?: string, signal?: AbortSignal): Promise<ArchitectSummary[]> {
  const params = new URLSearchParams();
  const q = query?.trim();
  if (q) params.set('q', q);
  const qs = params.toString();
  const path = qs ? `/api/architects?${qs}` : '/api/architects';
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: 'application/json' },
    signal
  });
  if (!response.ok) throw new Error(`${path} responded with ${response.status}`);
  const data = (await response.json()) as ApiArchitectsList;
  return (data.architects ?? []).map((item) => ({
    id: item.id,
    name: item.name,
    projectCount: item.projectCount ?? 0,
    cover: item.cover && (item.cover.src || item.cover.thumb) ? adaptPhoto(item.cover) : undefined
  }));
}

/** Curated Top-10 picker (`GET /api/architects/featured`). */
export async function fetchApiFeaturedArchitects(signal?: AbortSignal): Promise<ArchitectSummary[]> {
  const path = '/api/architects/featured';
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: 'application/json' },
    signal
  });
  if (!response.ok) throw new Error(`${path} responded with ${response.status}`);
  const data = (await response.json()) as ApiFeaturedArchitects;
  return (data.architects ?? [])
    .map((item) => ({
      id: item.id,
      name: item.name,
      projectCount: item.projectCount ?? 0,
      cover: item.cover && (item.cover.src || item.cover.thumb) ? adaptPhoto(item.cover) : undefined
    }))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/** One global filtered page (`GET /api/places`). */
export async function fetchApiAggregatePlaces({
  architectIds,
  group,
  bbox,
  limit = 100,
  cursor,
  signal
}: AggregatePlacesQuery): Promise<AggregatePlacesResult> {
  const params = new URLSearchParams({
    architectIds: architectIds.join(','),
    limit: String(limit)
  });
  if (group) params.set('group', group);
  if (bbox) params.set('bbox', bbox.map(String).join(','));
  if (cursor) params.set('cursor', cursor);

  const path = `/api/places?${params}`;
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: 'application/json' },
    signal
  });
  if (!response.ok) throw new Error(`${path} responded with ${response.status}`);
  const data = (await response.json()) as ApiAggregatePlaces;
  const hits = (data.places ?? []).flatMap((item): SearchPlaceHit[] => {
    const cityId = normalizeGuideId(item.city.id);
    const cityName =
      item.city.name?.trim() || (isBetweenCitiesId(cityId) ? 'Between cities' : cityId);
    const adapted = adaptGuide(
      { id: cityId, name: cityName, updated: '' },
      data.sources ?? {},
      [item]
    );
    const place = adapted.places[0];
    if (!place) return [];
    const city: CuratedCity = {
      ...adapted,
      country: item.city.country?.trim() || cityCountry(cityId),
      center: place.coordinates,
      placeCount: 1
    };
    return [{ key: `${cityId}:${place.id}`, city, place }];
  });
  return {
    hits,
    total: data.total ?? hits.length,
    nextCursor: data.nextCursor ?? null
  };
}

/** Projects for one architect (`GET /api/architects/:id`). */
export async function fetchApiArchitect(id: string, signal?: AbortSignal): Promise<ArchitectDetailResult> {
  const path = `/api/architects/${encodeURIComponent(id)}`;
  const response = await fetch(`${API_BASE}${path}`, {
    headers: { Accept: 'application/json' },
    signal
  });
  if (response.status === 404) throw new Error(`Architect "${id}" was not found.`);
  if (!response.ok) throw new Error(`${path} responded with ${response.status}`);
  const data = (await response.json()) as ApiArchitectDetail;
  const projects = (data.projects ?? [])
    .map((project, index) => adaptArchitectProject(project, index))
    .filter((hit): hit is ArchitectProjectHit => Boolean(hit));

  return {
    architect: {
      id: data.architect.id,
      name: data.architect.name,
      projectCount: data.architect.projectCount ?? projects.length
    },
    projects
  };
}
