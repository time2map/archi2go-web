import { LngLatBounds, type Map as MapboxMap, type LngLatBoundsLike } from 'mapbox-gl';
import { EUROPE_OVERVIEW, placeHasMapGeometry, type CuratedPlace, type PlaceGeometry } from '../places';
import {
  CITY_ZOOM,
  COMPACT_PIN_ZOOM,
  MAX_PHOTO_PINS,
  PHOTO_PIN_ALWAYS_ZOOM,
  MOBILE_QUERY_WIDTH,
  PHOTO_PIN_GAP,
  PHOTO_PIN_SIZE,
  PLACE_3D_BEARING,
  PLACE_3D_PITCH,
  PLACE_3D_ZOOM,
  PLACE_3D_ZOOM_MOBILE,
  PLACE_CAMERA_ANIMATE_MIN_ZOOM,
  PLACE_ORBIT_DURATION,
  PLACE_ZOOM,
  type MapViewportBounds,
  type SheetHeights,
  type SheetLevel
} from './config';

function walkGeometryCoords(node: unknown, visit: (lng: number, lat: number) => void) {
  if (!Array.isArray(node) || node.length === 0) return;
  if (typeof node[0] === 'number' && typeof node[1] === 'number') {
    if (Number.isFinite(node[0]) && Number.isFinite(node[1])) visit(node[0], node[1]);
    return;
  }
  for (const child of node) walkGeometryCoords(child, visit);
}

export function placeGeometryBounds(geometry: PlaceGeometry): LngLatBoundsLike | null {
  let minLng = Infinity;
  let minLat = Infinity;
  let maxLng = -Infinity;
  let maxLat = -Infinity;
  let count = 0;
  walkGeometryCoords(geometry.coordinates, (lng, lat) => {
    count += 1;
    minLng = Math.min(minLng, lng);
    minLat = Math.min(minLat, lat);
    maxLng = Math.max(maxLng, lng);
    maxLat = Math.max(maxLat, lat);
  });
  if (!count) return null;
  return [
    [minLng, minLat],
    [maxLng, maxLat]
  ];
}

export function getSheetHeights(viewportHeight: number): SheetHeights {
  if (viewportHeight < 520) {
    return { peek: 124, half: Math.max(124, Math.min(220, viewportHeight - 120)), full: viewportHeight - 16 };
  }
  return {
    peek: 132,
    half: Math.min(520, Math.max(300, Math.round(viewportHeight * 0.5))),
    full: viewportHeight - 64
  };
}

// The map stays usable behind a full sheet, so camera padding never exceeds the half sheet.
export function sheetMapPadding(level: SheetLevel, heights: SheetHeights) {
  return Math.min(heights[level], heights.half);
}

let mobileSheetPadding: number | null = null;
let desktopGlobalSearchActive = false;

export function setMobileSheetPadding(padding: number | null) {
  mobileSheetPadding = padding;
}

export function setDesktopGlobalSearchActive(active: boolean) {
  desktopGlobalSearchActive = active;
}

export function getMapPadding() {
  if (window.innerWidth < MOBILE_QUERY_WIDTH) {
    return {
      top: 24,
      right: 16,
      bottom: mobileSheetPadding ?? sheetMapPadding('half', getSheetHeights(window.innerHeight)),
      left: 16
    };
  }
  return {
    top: 32,
    right: 32,
    bottom: 32,
    left: (desktopGlobalSearchActive ? getGlobalSearchPanelsWidth() : getSidebarWidth()) + 16
  };
}

// Mirrors `--v2-sidebar: clamp(440px, 34vw, 560px)` in design-two.css, so the camera
// centres on the visible map strip even before the sidebar has mounted.
export function getSidebarWidth() {
  return Math.min(560, Math.max(440, Math.round(window.innerWidth * 0.34)));
}

// Mirrors fixed guide width + floating search card (`min(440px, 28vw)`).
export function getGlobalSearchPanelsWidth() {
  const context = getSidebarWidth();
  const results = Math.min(440, Math.max(340, Math.round(window.innerWidth * 0.28)));
  return context + results;
}

// Padding moves the camera's focal point; keep the geo under the *current* visual centre
// so a padding change does not reframe to a different spot in the strip.
export function setPaddingKeepingView(map: MapboxMap, padding: ReturnType<typeof getMapPadding>) {
  const container = map.getContainer();
  const current = map.getPadding();
  const left = current.left ?? 0;
  const right = current.right ?? 0;
  const top = current.top ?? 0;
  const bottom = current.bottom ?? 0;
  const x = (left + container.clientWidth - right) / 2;
  const y = (top + container.clientHeight - bottom) / 2;
  map.jumpTo({ center: map.unproject([x, y]), padding });
}

// The mobile map strip above the sheet is short, so the desktop zoom crops the surroundings.
export function getPlace3dZoom() {
  return window.innerWidth < MOBILE_QUERY_WIDTH ? PLACE_3D_ZOOM_MOBILE : PLACE_3D_ZOOM;
}

function boundsFromCorners(
  map: MapboxMap,
  width: number,
  top: number,
  bottom: number,
  buffer = 0,
  left = 0
): MapViewportBounds | null {
  if (!width || bottom <= top || width <= left) return null;
  const corners = [
    map.unproject([left, top]),
    map.unproject([width, top]),
    map.unproject([left, bottom]),
    map.unproject([width, bottom])
  ];
  const west = Math.min(...corners.map((corner) => corner.lng));
  const east = Math.max(...corners.map((corner) => corner.lng));
  const south = Math.min(...corners.map((corner) => corner.lat));
  const north = Math.max(...corners.map((corner) => corner.lat));
  const longitudePadding = (east - west) * buffer;
  const latitudePadding = (north - south) * buffer;
  return {
    west: west - longitudePadding,
    south: south - latitudePadding,
    east: east + longitudePadding,
    north: north + latitudePadding
  };
}

// map.getBounds() only covers the area inside the camera padding, which on mobile
// excludes everything behind the sheet, so use the whole container instead.
export function getBufferedMapBounds(map: MapboxMap): MapViewportBounds | null {
  const container = map.getContainer();
  return boundsFromCorners(map, container.clientWidth, 0, container.clientHeight, 0.2);
}

/** Geographic bounds of the map strip the user can actually see, clear of the desktop panel and mobile sheet. */
export function getVisibleMapBounds(map: MapboxMap): MapViewportBounds | null {
  const container = map.getContainer();
  const width = container.clientWidth;
  const height = container.clientHeight;
  if (!width || !height) return null;
  const mobile = window.innerWidth < MOBILE_QUERY_WIDTH;
  const leftInset = mobile
    ? 0
    : desktopGlobalSearchActive
      ? getGlobalSearchPanelsWidth()
      : getSidebarWidth();
  const bottomInset = mobile
    ? (mobileSheetPadding ?? sheetMapPadding('half', getSheetHeights(window.innerHeight)))
    : 0;
  return boundsFromCorners(map, width, 0, Math.max(0, height - bottomInset), 0, leftInset);
}

export function isPlaceInsideBounds(place: CuratedPlace, bounds: MapViewportBounds) {
  if (placeHasMapGeometry(place) && place.geometry) {
    const box = placeGeometryBounds(place.geometry);
    if (box) {
      const [[west, south], [east, north]] = box as [[number, number], [number, number]];
      return !(east < bounds.west || west > bounds.east || north < bounds.south || south > bounds.north);
    }
  }
  const [longitude, latitude] = place.coordinates;
  return longitude >= bounds.west && longitude <= bounds.east && latitude >= bounds.south && latitude <= bounds.north;
}

// Places arrive in guide-rank order, so the first non-overlapping ones in view get the photo pins.
export function pickPhotoPlaceIds(map: MapboxMap, places: CuratedPlace[], skipId: string | null) {
  const visible = map.getBounds();
  const ids = new Set<string>();
  if (!visible) return ids;
  const alwaysPhoto = map.getZoom() >= PHOTO_PIN_ALWAYS_ZOOM;
  const size = (map.getZoom() < COMPACT_PIN_ZOOM ? PHOTO_PIN_SIZE * 0.8 : PHOTO_PIN_SIZE) + PHOTO_PIN_GAP;
  const taken: { x: number; y: number }[] = [];
  for (const place of places) {
    if (!alwaysPhoto && ids.size >= MAX_PHOTO_PINS) break;
    if (place.id === skipId || !visible.contains(place.coordinates)) continue;
    const { x, y } = map.project(place.coordinates);
    // Pins grow upward from the point, so one right under the top edge would be cropped.
    if (!alwaysPhoto && y < size) continue;
    if (!alwaysPhoto && taken.some((point) => Math.abs(point.x - x) < size && Math.abs(point.y - y) < size)) continue;
    taken.push({ x, y });
    ids.add(place.id);
  }
  return ids;
}

export const applied3dObjects = new WeakMap<MapboxMap, boolean>();

export function setShow3dObjects(map: MapboxMap, show: boolean) {
  if (applied3dObjects.get(map) === show) return;
  try {
    // Standard draws extruded buildings from these flags. show3dObjects is ignored by the style.
    map.setConfigProperty('basemap', 'show3dBuildings', show);
    map.setConfigProperty('basemap', 'show3dLandmarks', show);
    map.setConfigProperty('basemap', 'show3dFacades', show);
    applied3dObjects.set(map, show);
  } catch {
    // Styles without the Standard basemap import don't expose this config.
  }
}

const compassBound = new WeakSet<MapboxMap>();

// Same cutoff as the zoom handler: above this the camera is already in the tilted 3D plane.
const PITCHED_PLANE = 20;

/** True when the camera is off north, or pitched away from the flat / 3D resting tilt. */
export function cameraOrientationShifted(map: MapboxMap) {
  const bearing = ((map.getBearing() % 360) + 360) % 360;
  const offNorth = bearing > 1 && bearing < 359;
  const pitch = map.getPitch();
  const pitchAligned = pitch < 1 || Math.abs(pitch - PLACE_3D_PITCH) < 1;
  return offNorth || !pitchAligned;
}

// North, and the place-focus tilt when the camera is already pitched. A flat map only loses its bearing.
export function bindCompassReset(map: MapboxMap) {
  if (compassBound.has(map)) return;
  compassBound.add(map);
  map.getContainer().addEventListener(
    'click',
    (event) => {
      const target = event.target;
      if (!(target instanceof Element) || !target.closest('.mapboxgl-ctrl-compass')) return;
      event.preventDefault();
      event.stopPropagation();
      map.stop();
      map.easeTo({
        bearing: 0,
        pitch: map.getPitch() > PITCHED_PLANE ? PLACE_3D_PITCH : 0,
        duration: 450
      });
    },
    true
  );
}

/** Soft pan/zoom only when the place sits outside the padded map frame. */
export function ensurePlaceVisible(map: MapboxMap, place: CuratedPlace) {
  const padding = getMapPadding();
  const point = map.project(place.coordinates);
  const size = map.getContainer();
  const inset = 48;
  const left = padding.left + inset;
  const right = size.clientWidth - padding.right - inset;
  const top = padding.top + inset;
  const bottom = size.clientHeight - padding.bottom - inset;
  const inside =
    point.x >= left && point.x <= right && point.y >= top && point.y <= bottom;
  if (inside) return;
  map.easeTo({
    center: place.coordinates,
    zoom: Math.max(map.getZoom(), Math.min(PLACE_ZOOM, map.getZoom() + 1.5)),
    padding,
    duration: 520
  });
}

export function focusPlaceCamera(
  map: MapboxMap,
  place: CuratedPlace,
  buildings3d: boolean,
  options?: { animate?: boolean }
) {
  // Far-out views: jump straight to the place so tiles load at the destination, not along a fly arc.
  const animate =
    options?.animate !== false && map.getZoom() >= PLACE_CAMERA_ANIMATE_MIN_ZOOM;
  const padding = getMapPadding();
  const bearing = buildings3d
    ? map.getPitch() > 20
      ? map.getBearing()
      : PLACE_3D_BEARING
    : 0;
  // Desktop 3D: leave headroom for the silhouette above the place.
  const headroom =
    buildings3d && window.innerWidth >= MOBILE_QUERY_WIDTH
      ? Math.min(160, Math.round(window.innerHeight * 0.14))
      : 0;
  const cameraPadding = headroom ? { ...padding, top: padding.top + headroom } : padding;

  // Line / polygon: zoom to the geometry bbox (pitch+bearing in the same move → then orbit).
  // Large extents stay pitched too — a flat fit leaves the shape buried under neighbouring pins.
  if (placeHasMapGeometry(place) && place.geometry) {
    const bounds = placeGeometryBounds(place.geometry);
    if (bounds) {
      const maxZoom = buildings3d ? getPlace3dZoom() : PLACE_ZOOM;
      const use3dPose = buildings3d;
      map.fitBounds(bounds, {
        padding: cameraPadding,
        maxZoom,
        duration: animate ? (use3dPose ? 1400 : 650) : 0,
        pitch: use3dPose ? PLACE_3D_PITCH : 0,
        bearing: use3dPose ? bearing : 0,
        essential: true
      });
      return;
    }
  }

  if (!buildings3d) {
    const view = {
      center: place.coordinates as [number, number],
      zoom: Math.max(map.getZoom(), PLACE_ZOOM),
      pitch: 0,
      bearing: 0,
      padding
    };
    if (animate) map.easeTo({ ...view, duration: 520 });
    else map.jumpTo(view);
    return;
  }

  const view = {
    center: place.coordinates as [number, number],
    // Keep a closer zoom if the user already zoomed in further than the place default.
    zoom: Math.max(map.getZoom(), getPlace3dZoom()),
    pitch: PLACE_3D_PITCH,
    bearing,
    padding: cameraPadding
  };
  if (!animate) {
    map.jumpTo(view);
    return;
  }
  map.flyTo({
    ...view,
    duration: 1400,
    curve: 1.2,
    essential: true
  });
}

// Mapbox's documented camera-orbit pattern updates only the native map camera per frame.
// React state changes only when the orbit starts or ends.
export function startPlaceCameraOrbit(map: MapboxMap, onComplete: () => void) {
  const startBearing = map.getBearing();
  let frameId = 0;
  let startTime: number | null = null;
  let cancelled = false;

  const frame = (time: number) => {
    if (cancelled) return;
    startTime ??= time;
    const progress = Math.min(1, (time - startTime) / PLACE_ORBIT_DURATION);
    // Start moving immediately, then ease gently into the final bearing.
    const easedProgress = 1 - Math.pow(1 - progress, 1.35);
    map.rotateTo(startBearing + 360 * easedProgress, { duration: 0 });
    if (progress < 1) {
      frameId = window.requestAnimationFrame(frame);
      return;
    }
    onComplete();
  };

  frameId = window.requestAnimationFrame(frame);
  return () => {
    cancelled = true;
    window.cancelAnimationFrame(frameId);
  };
}

export function focusCityCamera(map: MapboxMap, center: [number, number], duration = 650) {
  map.easeTo({
    center,
    zoom: CITY_ZOOM,
    pitch: 0,
    bearing: 0,
    padding: getMapPadding(),
    duration
  });
}

/** Opens a regional exploration view with enough context to discover works between cities. */
export function focusWorldCamera(map: MapboxMap, duration = 650) {
  map.easeTo({
    ...EUROPE_OVERVIEW,
    pitch: 0,
    bearing: 0,
    padding: getMapPadding(),
    duration
  });
}

