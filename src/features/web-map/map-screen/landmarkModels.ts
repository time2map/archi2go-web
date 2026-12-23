import type { Map as MapboxMap } from 'mapbox-gl';

/** Landmark models start drawing at this Standard zoom. */
const LANDMARK_MODEL_MIN_ZOOM = 14;
/** Place pins can sit on an entrance, slightly outside the model center. */
const LANDMARK_MATCH_PADDING_M = 32;
const TILE_EXTENT = 8192;

type LandmarkNode = {
  aabb?: { min?: number[]; max?: number[] };
};

type LandmarkBucket = {
  nodesInfo?: LandmarkNode[];
};

type LandmarkTile = {
  state?: string;
  tileID?: { canonical?: { z: number; x: number; y: number } };
  buckets?: Record<string, LandmarkBucket | undefined>;
};

type LandmarkSourceCache = {
  _tiles?: Record<string, LandmarkTile>;
};

type StyleInternals = {
  _mergedSourceCaches?: Record<string, LandmarkSourceCache>;
  _mergedLayers?: Record<string, { visibility?: string }>;
};

function styleInternals(map: MapboxMap): StyleInternals | null {
  const style = (map as MapboxMap & { style?: StyleInternals }).style;
  return style ?? null;
}

function findScopedKey(record: Record<string, unknown> | undefined, token: string) {
  if (!record) return null;
  return Object.keys(record).find((key) => key === token || key.includes(token)) ?? null;
}

function landmarkSourceCache(map: MapboxMap): LandmarkSourceCache | null {
  const caches = styleInternals(map)?._mergedSourceCaches;
  const key = findScopedKey(caches, '3dbuildings');
  return key && caches ? caches[key] ?? null : null;
}

function landmarksConfigured(map: MapboxMap) {
  try {
    return map.getConfigProperty('basemap', 'show3dLandmarks') !== false;
  } catch {
    return false;
  }
}

function landmarkLayerVisible(map: MapboxMap) {
  if (!landmarksConfigured(map)) return false;
  const layers = styleInternals(map)?._mergedLayers;
  const key = findScopedKey(layers, 'building-models');
  if (!key || !layers) return false;
  return layers[key]?.visibility !== 'none';
}

function tileCoordToLngLat(z: number, x: number, y: number, tileX: number, tileY: number): [number, number] {
  const lng = ((x + tileX / TILE_EXTENT) / 2 ** z) * 360 - 180;
  const worldY = (y + tileY / TILE_EXTENT) / 2 ** z;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - 2 * worldY))) * 180) / Math.PI;
  return [lng, lat];
}

function pointNearBounds(
  coordinates: [number, number],
  west: number,
  south: number,
  east: number,
  north: number
) {
  const [lng, lat] = coordinates;
  const padLat = LANDMARK_MATCH_PADDING_M / 110540;
  const padLng = LANDMARK_MATCH_PADDING_M / (111320 * Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  return lng >= west - padLng && lng <= east + padLng && lat >= south - padLat && lat <= north + padLat;
}

/** True once the landmark model tiles for the current view have finished loading. */
export function landmarkModelsReady(map: MapboxMap) {
  if (map.getZoom() < LANDMARK_MODEL_MIN_ZOOM || map.isMoving()) return false;
  if (!landmarksConfigured(map)) return true;
  if (!landmarkLayerVisible(map)) return false;
  const tiles = landmarkSourceCache(map)?._tiles;
  if (!tiles) return false;
  const ids = Object.keys(tiles);
  if (!ids.length) return false;
  return ids.every((id) => {
    const state = tiles[id]?.state;
    return state === 'loaded' || state === 'errored';
  });
}

/** Whether a Standard landmark model covers this place coordinate. */
export function placeHasLandmarkModel(map: MapboxMap, coordinates: [number, number]) {
  if (!Number.isFinite(coordinates[0]) || !Number.isFinite(coordinates[1])) return false;
  if (!landmarkLayerVisible(map)) return false;
  const tiles = landmarkSourceCache(map)?._tiles;
  if (!tiles) return false;

  for (const tile of Object.values(tiles)) {
    const canonical = tile.tileID?.canonical;
    if (!canonical) continue;
    const buckets = tile.buckets ?? {};
    const bucketKey = findScopedKey(buckets, 'building-models');
    const nodes = bucketKey ? buckets[bucketKey]?.nodesInfo : undefined;
    if (!nodes?.length) continue;

    for (const node of nodes) {
      const min = node.aabb?.min;
      const max = node.aabb?.max;
      if (!min || !max || min.length < 2 || max.length < 2) continue;
      const southWest = tileCoordToLngLat(canonical.z, canonical.x, canonical.y, min[0], max[1]);
      const northEast = tileCoordToLngLat(canonical.z, canonical.x, canonical.y, max[0], min[1]);
      const west = Math.min(southWest[0], northEast[0]);
      const east = Math.max(southWest[0], northEast[0]);
      const south = Math.min(southWest[1], northEast[1]);
      const north = Math.max(southWest[1], northEast[1]);
      if (pointNearBounds(coordinates, west, south, east, north)) return true;
    }
  }
  return false;
}
