import {
  CATEGORY_META,
  type CuratedCity,
  type CuratedPlace,
  type PlaceArchitectCredit,
  type PlaceCategory,
  type PlaceGeometry,
  type PlaceGeometryKind,
  type PlacePhoto,
  type PlaceSource
} from '../places';

/** Photo and source shapes shared by the content files and the API. */
export type ContentPhoto = {
  file?: string;
  src: string;
  thumb: string;
  page: string;
  author: string;
  license: string;
  licenseUrl: string | null;
};

export type ContentSource = {
  publisher: string;
  author?: string | null;
  title: string;
  url: string;
  date?: string | null;
  type?: string;
};

export type ContentArchitectCredit = {
  id?: string | null;
  name?: string | null;
};

export type ContentPlace = {
  id: string;
  title: string;
  architect?: string | null;
  architects?: ContentArchitectCredit[] | null;
  year?: string | null;
  area?: string | null;
  group?: string | null;
  why?: string | null;
  sources?: string[];
  photos?: ContentPhoto[];
  /** API shapes[] — non-empty means a line/area extent, forced into Walk. */
  shapes?: unknown[] | null;
  coordinates: [number, number] | null;
  geometryKind?: PlaceGeometryKind;
  geometry?: PlaceGeometry;
};

function adaptArchitectCredits(
  credits: ContentArchitectCredit[] | null | undefined
): PlaceArchitectCredit[] {
  if (!credits?.length) return [];
  const seen = new Set<string>();
  const out: PlaceArchitectCredit[] = [];
  for (const credit of credits) {
    const id = credit?.id?.trim();
    const name = credit?.name?.trim();
    if (!id || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ id, name });
  }
  return out;
}

export class CityNotFoundError extends Error {
  constructor(cityId: string) {
    super(`City "${cityId}" was not found.`);
    this.name = 'CityNotFoundError';
  }
}

/** Pseudo-city id for GET /api/between-cities — works outside curated city guides. */
export const WORLD_CITY_ID = 'between-cities';
/** Pre-rename id still found in bookmarks / localStorage / older search hits. */
export const WORLD_CITY_ID_LEGACY = 'world';

/** Normalize legacy `world` → `between-cities`. */
export function normalizeGuideId(cityId: string) {
  return cityId === WORLD_CITY_ID_LEGACY ? WORLD_CITY_ID : cityId;
}

/** True for Between cities (current or legacy id). */
export function isBetweenCitiesId(cityId: string | null | undefined) {
  return cityId === WORLD_CITY_ID || cityId === WORLD_CITY_ID_LEGACY;
}

const CITY_COUNTRY: Record<string, string> = {
  madrid: 'Spain',
  barcelona: 'Spain',
  bordeaux: 'France',
  valencia: 'Spain',
  paris: 'France',
  copenhagen: 'Denmark',
  rotterdam: 'Netherlands',
  hamburg: 'Germany',
  [WORLD_CITY_ID]: 'Worldwide',
  [WORLD_CITY_ID_LEGACY]: 'Worldwide'
};

const CITY_ART: Record<string, string> = {
  madrid: '#c28164',
  barcelona: '#d98c62',
  bordeaux: '#8a624b',
  valencia: '#e4b059',
  paris: '#7f879e',
  copenhagen: '#477353',
  rotterdam: '#2f6d74',
  hamburg: '#715579',
  [WORLD_CITY_ID]: '#176b87',
  [WORLD_CITY_ID_LEGACY]: '#176b87'
};

const PLACEHOLDER_TONES = ['ochre', 'timber', 'stone', 'garden', 'concrete', 'brick', 'sand', 'red'] as const;

export function cityCountry(cityId: string) {
  return CITY_COUNTRY[cityId] ?? 'Europe';
}

export function cityArt(cityId: string) {
  return CITY_ART[cityId] ?? '#d98c62';
}

function median(values: number[]) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const LEGACY_WALK_IDS = new Set([
  'cirkelbroen',
  'cykelslangen',
  'hofbogen-schieblock',
  'kastrup',
  'konditaget',
  'lillelangebro',
  'myh',
  'rif010'
]);

const LEGACY_TOURISM_IDS = new Set([
  'base',
  'blueplanet',
  'coloniaguell',
  'darwin',
  'energiebunker',
  'ss-rotterdam'
]);

function placeHasShapes(place: Pick<ContentPlace, 'shapes'>): boolean {
  return Boolean(place.shapes?.some(Boolean));
}

/**
 * The API still exposes the previous five-group taxonomy. Accept the new values
 * as soon as the content API ships them, while keeping existing guides useful.
 * Non-empty shapes[] (streets, parks, areas) always maps to Walk.
 */
function adaptCategory(place: Pick<ContentPlace, 'id' | 'group' | 'shapes'>): PlaceCategory {
  if (placeHasShapes(place)) return 'walk';
  if (place.group === 'tourism' || place.group === 'walk') return place.group;
  if (place.group === 'city-core') return 'tourism';
  if (place.group === 'parks') return 'walk';
  if (place.group === 'unusual') {
    if (LEGACY_WALK_IDS.has(place.id)) return 'walk';
    if (LEGACY_TOURISM_IDS.has(place.id)) return 'tourism';
  }
  // architecture, housing, most former unusual works, and unknown future values
  // remain in the broad modernist/contemporary architecture collection.
  return 'architecture';
}

export function adaptPhoto(photo: ContentPhoto): PlacePhoto {
  // Wikimedia only serves certain thumb widths. Inventing sizes like 160/420 often 400s.
  // Prefer the JSON URLs as-is: `thumb` (~120px) for markers, `src` (~960px) for cards/detail.
  return {
    src: photo.src,
    thumb: photo.src || photo.thumb,
    marker: photo.thumb || photo.src,
    page: photo.page,
    author: photo.author,
    license: photo.license,
    licenseUrl: photo.licenseUrl ?? ''
  };
}

export function buildPlace(
  place: ContentPlace,
  citySources: Record<string, ContentSource>,
  index: number,
  fallbackWhy = 'A curated stop from the Archi2go city guide.'
): CuratedPlace | null {
  if (!place.coordinates) return null;

  const category = adaptCategory(place);
  const photos = (place.photos ?? []).filter((item) => item.src || item.thumb).map(adaptPhoto);
  const sources: PlaceSource[] = (place.sources ?? [])
    .map((sourceId) => citySources[sourceId])
    .filter(Boolean)
    .map((source) => ({
      label: source.title || source.publisher,
      publisher: source.publisher || source.title,
      url: source.url
    }));

  const architects = adaptArchitectCredits(place.architects);

  return {
    id: place.id,
    title: place.title,
    type: CATEGORY_META[category].label,
    category,
    architect: place.architect ?? undefined,
    architects: architects.length ? architects : undefined,
    year: place.year ?? undefined,
    area: place.area ?? undefined,
    why: place.why?.trim() || fallbackWhy,
    coordinates: place.coordinates,
    geometryKind: place.geometryKind ?? 'point',
    geometry: place.geometry,
    placeholderTone: PLACEHOLDER_TONES[index % PLACEHOLDER_TONES.length],
    photo: photos[0],
    photos,
    sources
  };
}

export function buildCity(
  city: { id: string; name: string; updated: string; cover?: PlacePhoto },
  places: CuratedPlace[]
): CuratedCity {
  return {
    id: city.id,
    name: city.name,
    country: cityCountry(city.id),
    updated: city.updated,
    placeCount: places.length,
    cover: city.cover,
    art: cityArt(city.id),
    center: [median(places.map((place) => place.coordinates[0])), median(places.map((place) => place.coordinates[1]))],
    places
  };
}
