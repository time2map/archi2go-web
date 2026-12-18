export type PlaceCategory = 'architecture' | 'tourism' | 'walk';

/** How the place is drawn on the map: photo pin vs GL line/fill from API shapes. */
export type PlaceGeometryKind = 'point' | 'line' | 'area';

export type PlaceLineGeometry = {
  type: 'LineString' | 'MultiLineString';
  coordinates: number[][] | number[][][];
};

export type PlaceAreaGeometry = {
  type: 'Polygon' | 'MultiPolygon';
  coordinates: number[][][] | number[][][][];
};

export type PlaceGeometry = PlaceLineGeometry | PlaceAreaGeometry;

export type PlacePhoto = {
  src: string;
  thumb: string;
  marker: string;
  page: string;
  author: string;
  license: string;
  licenseUrl: string;
};

export type PlaceSource = {
  label: string;
  publisher: string;
  url: string;
};

/** Split credits from the API (`architects: [{ id, name }]`). Byline `architect` stays for display. */
export type PlaceArchitectCredit = {
  id: string;
  name: string;
};

export type CuratedPlace = {
  id: string;
  title: string;
  type: string;
  category: PlaceCategory;
  /** Legacy / display byline — may list several names in one string. */
  architect?: string;
  /** Individual architects/studios with catalog ids when the API provides them. */
  architects?: PlaceArchitectCredit[];
  year?: string;
  area?: string;
  why: string;
  coordinates: [longitude: number, latitude: number];
  /** Defaults to point when omitted (fixtures / older payloads). */
  geometryKind?: PlaceGeometryKind;
  /** Drawable extent from API shapes; absent for pin-only places. */
  geometry?: PlaceGeometry;
  placeholderTone: string;
  photo?: PlacePhoto;
  photos: PlacePhoto[];
  sources: PlaceSource[];
};

export function placeHasCoordinates(place: Pick<CuratedPlace, 'coordinates'>): boolean {
  return Number.isFinite(place.coordinates[0]) && Number.isFinite(place.coordinates[1]);
}

export function placeHasMapGeometry(place: CuratedPlace): boolean {
  return Boolean(place.geometry && place.geometryKind && place.geometryKind !== 'point');
}

/** Lines/polygons only in Walk + All when geometry is enabled for the current map scale. */
export function placeShowsMapGeometry(
  place: CuratedPlace,
  categoryFilter: 'all' | PlaceCategory,
  suppressGeometry: boolean
): boolean {
  if (suppressGeometry) return false;
  if (categoryFilter !== 'all' && categoryFilter !== 'walk') return false;
  if (place.category !== 'walk') return false;
  return placeHasMapGeometry(place);
}

/** What the city picker needs; available before a city's places are loaded. */
export type CitySummary = {
  id: string;
  name: string;
  country: string;
  updated: string;
  placeCount: number;
  cover?: PlacePhoto;
  art: string;
  center: [longitude: number, latitude: number];
};

export type CuratedCity = CitySummary & {
  places: CuratedPlace[];
};

const CATEGORY_BLURB: Record<PlaceCategory, string> = {
  architecture: 'Modernist and contemporary buildings.',
  tourism: 'Notable places worth visiting, including historic landmarks.',
  walk: 'Places and areas worth exploring on foot, including streets, parks and neighbourhoods.'
};

export const CATEGORY_META: Record<PlaceCategory, { label: string; color: string }> = {
  architecture: { label: 'Modern architecture', color: '#176b87' },
  tourism: { label: 'Tourism', color: '#bd4039' },
  walk: { label: 'Walk', color: '#477353' }
};

export function placeByline(place: Pick<CuratedPlace, 'architect' | 'year'>) {
  return [place.architect, place.year].filter(Boolean).join(', ');
}

/** Clickable Architects credits: prefer API `architects[]`, else the whole byline string. */
export function placeArchitectCredits(
  place: Pick<CuratedPlace, 'architect' | 'architects'>
): Array<{ id?: string; name: string }> {
  if (place.architects?.length) return place.architects.map((credit) => ({ id: credit.id, name: credit.name }));
  const byline = place.architect?.trim();
  return byline ? [{ name: byline }] : [];
}

export const EUROPE_OVERVIEW = {
  center: [4.2, 48.2] as [number, number],
  zoom: 4.15,
  pitch: 0,
  bearing: 0
};

export function cityGuideCopy(city: CuratedCity, category: 'all' | PlaceCategory = 'all') {
  if (category !== 'all') {
    return {
      eyebrow: `${city.name}, ${city.country}`,
      title: CATEGORY_META[category].label,
      summary: CATEGORY_BLURB[category]
    };
  }

  return {
    eyebrow: city.country,
    title: city.name,
    summary: ''
  };
}
