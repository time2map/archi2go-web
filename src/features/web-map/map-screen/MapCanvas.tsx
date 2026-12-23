import { useCallback, useEffect, useMemo, useRef, useState, type MutableRefObject } from 'react';
import type { GeolocateControl as GeolocateControlInstance, Map as MapboxMap } from 'mapbox-gl';
import Map, { AttributionControl, GeolocateControl, NavigationControl, Popup } from 'react-map-gl/mapbox';
import {
  EUROPE_OVERVIEW,
  placeHasMapGeometry,
  placeShowsMapGeometry,
  type CitySummary,
  type CuratedCity,
  type CuratedPlace
} from '../places';
import {
  CITY_ZOOM,
  COMPACT_MARKER_MODE,
  DOT_PIN_STYLE,
  MAPBOX_STYLE,
  MAPBOX_TOKEN,
  PLACE_3D_BEARING,
  MAP_MAX_PITCH,
  PLACE_3D_PITCH,
  PLACE_ZOOM,
  BUILDINGS_3D_MIN_ZOOM,
  CITY_ENTER_FROM_WORLD_ZOOM,
  POI_LABELS_MIN_ZOOM,
  WORLD_GEOMETRY_MIN_ZOOM,
  WORLD_ENTER_ZOOM,
  type CategoryFilter,
  type MapViewportBounds,
  type SheetLevel
} from './config';
import {
  applied3dObjects,
  bindCompassReset,
  cameraOrientationShifted,
  focusPlaceCamera,
  setShow3dObjects,
  getBufferedMapBounds,
  getMapPadding,
  getPlace3dZoom,
  getVisibleMapBounds,
  startPlaceCameraOrbit
} from './mapCamera';
import {
  ensureCustomPlaceLabels,
  ensureCustomRoadLabels,
  SURVEY_MAP_DESIGN,
  syncRoadLabelVisibility,
  syncWorldPlaceLabelVisibility
} from './mapDesigns';
import { Buildings3DControl, HoverPreview, LocateControl, MapCityMarker, MapPlaceMarker, OrbitControl } from './MapMarkers';
import { landmarkModelsReady, placeHasLandmarkModel } from './landmarkModels';
import { PlaceGeometryLayers, type GeometryHoverBridge } from './PlaceGeometryLayers';
import { Icon } from './ui';

const currentBasemap = SURVEY_MAP_DESIGN.basemap;

type MarkerCollisionBox = { left: number; right: number; top: number; bottom: number };

function markerBoxesOverlap(a: MarkerCollisionBox, b: MarkerCollisionBox) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

/**
 * Between cities: sparse custom labels (countries → capitals → cities).
 * Standard place labels stay off — they dump states/towns/neighbourhoods.
 * City guides: quiet basemap; street POIs only at close zoom.
 */
function syncBasemapLabels(map: MapboxMap, worldMode: boolean) {
  try {
    if (map.getConfigProperty('basemap', 'showPlaceLabels') !== false) {
      map.setConfigProperty('basemap', 'showPlaceLabels', false);
    }
    const showPois = !worldMode && map.getZoom() >= POI_LABELS_MIN_ZOOM;
    if (map.getConfigProperty('basemap', 'showPointOfInterestLabels') !== showPois) {
      map.setConfigProperty('basemap', 'showPointOfInterestLabels', showPois);
    }
  } catch {
    // Classic styles have no Standard basemap config.
  }
  syncWorldPlaceLabelVisibility(map, worldMode);
  syncRoadLabelVisibility(map, !worldMode);
}

export function MapCanvas({
  activeCity,
  isWorldMode,
  mapZoom,
  selectedPlace,
  selectedPlaceId,
  renderedMapPlaces,
  guideCities,
  showCityPins,
  activeCategory,
  photoPlaceIds,
  previewPlace,
  previewPlaceId,
  highlightedPlaceId,
  buildings3d,
  buildings3dRef,
  effectiveBuildings3d,
  isCompactPins,
  isMobileSheet,
  sheetLevel,
  mapRef,
  isUserZoomingRef,
  updateZoomModes,
  onMapReady,
  onMapError,
  onViewportBounds,
  onSelectPlace,
  onSelectCity,
  onPreviewHover,
  onToggleBuildings3d,
  onMapClick,
  onDragStart,
  onUserMoveStart,
  onZoomSettled,
  changeSheetLevel
}: {
  activeCity: CuratedCity;
  isWorldMode: boolean;
  mapZoom: number;
  selectedPlace: CuratedPlace | null;
  selectedPlaceId: string | null;
  renderedMapPlaces: CuratedPlace[];
  guideCities: CitySummary[];
  showCityPins: boolean;
  activeCategory: CategoryFilter;
  photoPlaceIds: ReadonlySet<string>;
  previewPlace: CuratedPlace | null;
  previewPlaceId: string | null;
  highlightedPlaceId: string | null;
  buildings3d: boolean;
  buildings3dRef: MutableRefObject<boolean>;
  effectiveBuildings3d: boolean;
  isCompactPins: boolean;
  isMobileSheet: boolean;
  sheetLevel: SheetLevel;
  mapRef: MutableRefObject<MapboxMap | null>;
  isUserZoomingRef: MutableRefObject<boolean>;
  updateZoomModes: (zoom: number) => void;
  onMapReady: () => void;
  onMapError: (message: string | null) => void;
  onViewportBounds: (bounds: MapViewportBounds | null) => void;
  onSelectPlace: (place: CuratedPlace) => void;
  onSelectCity: (cityId: string) => void;
  onPreviewHover: (placeId: string, hovered: boolean, immediate?: boolean) => void;
  onToggleBuildings3d: () => void;
  onMapClick: () => void;
  onDragStart: () => void;
  onUserMoveStart: () => void;
  onZoomSettled?: (zoom: number, userInitiated: boolean) => void;
  changeSheetLevel: (level: SheetLevel) => void;
}) {
  const loggedZoomRef = useRef<string | null>(null);
  const orbitCancelRef = useRef<(() => void) | null>(null);
  const orbitingRef = useRef(false);
  /** Drag/pinch mid-orbit can still emit a map click — don't treat that as "close place". */
  const suppressCloseOnClickRef = useRef(false);
  const suppressCloseTimerRef = useRef<number | null>(null);
  // Last settled zoom — used to detect crossing into the 3D buildings band.
  const lastZoomRef = useRef<number | null>(null);
  const previewPlaceIdRef = useRef(previewPlaceId);
  previewPlaceIdRef.current = previewPlaceId;
  const geometryHoverBridgeRef = useRef<GeometryHoverBridge>({
    popupActive: false,
    cancelPendingClear: () => undefined,
    clearHover: () => undefined
  });
  const [mapLoaded, setMapLoaded] = useState(false);
  const [locateNotice, setLocateNotice] = useState<string | null>(null);
  const [userLocateActive, setUserLocateActive] = useState(false);
  const [locatePending, setLocatePending] = useState(false);
  const [cameraShifted, setCameraShifted] = useState(false);
  const geolocateRef = useRef<GeolocateControlInstance | null>(null);
  const userLocateActiveRef = useRef(false);
  const locatePendingRef = useRef(false);
  const locateRetriedRef = useRef(false);
  const isMobileSheetRef = useRef(isMobileSheet);
  isMobileSheetRef.current = isMobileSheet;
  userLocateActiveRef.current = userLocateActive;
  const [isOrbiting, setIsOrbiting] = useState(false);
  const [orbitPreparing, setOrbitPreparing] = useState(false);
  const orbitPreparingRef = useRef(false);
  const orbitPrepareGenRef = useRef(0);
  const handleGeometryHover = useCallback(
    (placeId: string, hovered: boolean) => {
      if (!placeId) {
        if (geometryHoverBridgeRef.current.popupActive) return;
        // Cancel a pending geometry settle even when the card never opened.
        onPreviewHover(previewPlaceIdRef.current ?? '', false);
        return;
      }
      // Layer already applied HOVER_PREVIEW_OPEN_MS — open the card without a second wait.
      onPreviewHover(placeId, hovered, true);
    },
    [onPreviewHover]
  );
  /** Pins sit above the canvas; map mousemove never sees leave when the cursor enters a pin. */
  const handleMarkerHover = useCallback(
    (placeId: string, hovered: boolean) => {
      if (hovered) geometryHoverBridgeRef.current.clearHover();
      onPreviewHover(placeId, hovered);
    },
    [onPreviewHover]
  );
  const readViewportBounds = useCallback(
    (map: MapboxMap): MapViewportBounds | null => {
      // World / area filter: the strip above the sheet, not camera padding (avoids sheet-driven jumps).
      if (isWorldMode) return getVisibleMapBounds(map);
      return getBufferedMapBounds(map);
    },
    [isWorldMode]
  );

  useEffect(() => {
    const container = mapRef.current?.getContainer();
    if (!mapLoaded || !container) return;
    const onControlClick = (event: MouseEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('.mapboxgl-ctrl-zoom-in, .mapboxgl-ctrl-zoom-out')) {
        onUserMoveStart();
      }
    };
    container.addEventListener('click', onControlClick, true);
    return () => container.removeEventListener('click', onControlClick, true);
  }, [mapLoaded, mapRef, onUserMoveStart]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapLoaded || !map) return;
    syncBasemapLabels(map, isWorldMode);
  }, [isWorldMode, mapLoaded, mapRef]);

  const stopOrbit = useCallback(() => {
    orbitPrepareGenRef.current += 1;
    orbitPreparingRef.current = false;
    setOrbitPreparing(false);
    orbitCancelRef.current?.();
    orbitCancelRef.current = null;
    if (!orbitingRef.current) return;
    orbitingRef.current = false;
    setIsOrbiting(false);
    const map = mapRef.current;
    if (map) onViewportBounds(readViewportBounds(map));
  }, [mapRef, onViewportBounds, readViewportBounds]);

  const takeOverCamera = useCallback(() => {
    const wasBusy = orbitingRef.current || orbitPreparingRef.current;
    stopOrbit();
    if (!wasBusy) return;
    // Stopping the orbit often synthesizes a click on mouseup — keep the place selected.
    suppressCloseOnClickRef.current = true;
    if (suppressCloseTimerRef.current !== null) window.clearTimeout(suppressCloseTimerRef.current);
    suppressCloseTimerRef.current = window.setTimeout(() => {
      suppressCloseTimerRef.current = null;
      suppressCloseOnClickRef.current = false;
    }, 400);
  }, [stopOrbit]);

  const selectedHasGeometry = Boolean(selectedPlace && placeHasMapGeometry(selectedPlace));
  const [placeHasLandmark, setPlaceHasLandmark] = useState(false);
  const [landmarkStatusReady, setLandmarkStatusReady] = useState(true);
  /** Keep the 360 control on the map whenever 3D buildings are actually drawn. */
  const showOrbitControl = effectiveBuildings3d;
  const landmarkCheckPending = Boolean(
    showOrbitControl && selectedPlaceId && !selectedHasGeometry && !landmarkStatusReady
  );

  useEffect(() => {
    setPlaceHasLandmark(false);
    const map = mapRef.current;
    const coordinates = selectedPlace?.coordinates;
    const shouldCheck = Boolean(
      mapLoaded && map && selectedPlaceId && buildings3d && coordinates && !selectedHasGeometry
    );
    if (!shouldCheck || !map || !coordinates) {
      setLandmarkStatusReady(true);
      return;
    }

    setLandmarkStatusReady(false);
    let cancelled = false;
    const evaluate = () => {
      if (cancelled || !landmarkModelsReady(map)) return;
      setPlaceHasLandmark(placeHasLandmarkModel(map, coordinates));
      setLandmarkStatusReady(true);
    };

    map.on('idle', evaluate);
    map.on('moveend', evaluate);
    evaluate();
    return () => {
      cancelled = true;
      map.off('idle', evaluate);
      map.off('moveend', evaluate);
    };
  }, [buildings3d, mapLoaded, mapRef, selectedHasGeometry, selectedPlace, selectedPlaceId]);

  const startOrbit = useCallback(() => {
    const map = mapRef.current;
    if (!map || !buildings3d) return;
    orbitPreparingRef.current = false;
    setOrbitPreparing(false);
    orbitCancelRef.current?.();
    orbitingRef.current = true;
    setIsOrbiting(true);
    map.stop();
    orbitCancelRef.current = startPlaceCameraOrbit(map, () => {
      orbitCancelRef.current = null;
      orbitingRef.current = false;
      setIsOrbiting(false);
      onViewportBounds(readViewportBounds(map));
    });
  }, [buildings3d, mapRef, onViewportBounds, readViewportBounds]);

  /** Manual 360 control: reframe a selected point place first, otherwise orbit the current 3D view. */
  const resumeOrbit = useCallback(() => {
    const map = mapRef.current;
    if (!map || !buildings3d) return;
    stopOrbit();
    map.stop();
    const prepareGen = orbitPrepareGenRef.current + 1;
    orbitPrepareGenRef.current = prepareGen;
    orbitPreparingRef.current = true;
    setOrbitPreparing(true);

    // fitBounds/easeTo to an already-framed camera may never emit moveend — always fall back.
    const onceSettled = (next: () => void, waitMs: number) => {
      let done = false;
      const finish = () => {
        if (done || prepareGen !== orbitPrepareGenRef.current) return;
        done = true;
        map.off('moveend', finish);
        window.clearTimeout(timer);
        next();
      };
      map.once('moveend', finish);
      const timer = window.setTimeout(finish, waitMs);
    };

    const beginOrbit = () => {
      if (prepareGen !== orbitPrepareGenRef.current || orbitingRef.current) return;
      if (map.getPitch() < 20) {
        map.easeTo({
          pitch: PLACE_3D_PITCH,
          bearing: Math.abs(map.getBearing()) < 1 ? PLACE_3D_BEARING : map.getBearing(),
          duration: 500,
          essential: true
        });
        onceSettled(() => {
          if (prepareGen === orbitPrepareGenRef.current && !orbitingRef.current) startOrbit();
        }, 600);
        return;
      }
      startOrbit();
    };

    const pointPlace = selectedPlace && !placeHasMapGeometry(selectedPlace) ? selectedPlace : null;
    if (pointPlace) focusPlaceCamera(map, pointPlace, true);
    if (map.isMoving()) onceSettled(beginOrbit, 1600);
    else beginOrbit();
  }, [buildings3d, mapRef, selectedPlace, startOrbit, stopOrbit]);

  // Turning 3D off, or zooming out of the 3D range, stops an in-flight orbit.
  useEffect(() => {
    if (!buildings3d || !effectiveBuildings3d) stopOrbit();
  }, [buildings3d, effectiveBuildings3d, stopOrbit]);

  // Auto-orbit only when the selected place changes (with 3D already on), not on the 3D toggle.
  // Skip places with line/polygon geometry — orbit over walk shapes is noise.
  // On the phone the flight waits for the orbit button.
  useEffect(() => {
    stopOrbit();
    const map = mapRef.current;
    if (!mapLoaded || !map || !selectedPlaceId || !buildings3dRef.current || !placeHasLandmark) return;
    if (isMobileSheet) return;
    if (selectedPlace && placeHasMapGeometry(selectedPlace)) return;
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return;

    const startWhenSettled = () => {
      if (orbitingRef.current) return;
      if (map.getPitch() < 20) {
        map.easeTo({
          pitch: PLACE_3D_PITCH,
          bearing: Math.abs(map.getBearing()) < 1 ? PLACE_3D_BEARING : map.getBearing(),
          duration: 700,
          essential: true
        });
        map.once('moveend', () => {
          if (orbitingRef.current || map.getPitch() < 20) return;
          startOrbit();
        });
        return;
      }
      startOrbit();
    };
    if (map.isMoving()) map.once('moveend', startWhenSettled);
    else startWhenSettled();
    return () => {
      map.off('moveend', startWhenSettled);
      stopOrbit();
    };
  }, [buildings3dRef, isMobileSheet, mapLoaded, mapRef, placeHasLandmark, selectedPlace, selectedPlaceId, startOrbit, stopOrbit]);

  const requestUserLocation = useCallback(() => {
    const map = mapRef.current;
    const control = geolocateRef.current;
    if (!map || !control) return;
    if (!userLocateActiveRef.current) {
      // A second tap while the first fix is still pending would switch Mapbox tracking off.
      if (locatePendingRef.current) return;
      // A failed watch stays in an error state. One trigger returns it to off; the next one starts again.
      if (control._watchState !== 'OFF') control.trigger();
      // Coarse first: a granted permission often times out on a fresh high-accuracy GPS lock.
      control.options.positionOptions = { enableHighAccuracy: false, timeout: 20000, maximumAge: 120000 };
      const started = control.trigger();
      if (!started) {
        setLocateNotice('Location is unavailable right now.');
        return;
      }
      locatePendingRef.current = true;
      locateRetriedRef.current = false;
      setLocatePending(true);
      setLocateNotice('Finding your location…');
      return;
    }
    const pitch = map.getPitch() > 20 ? PLACE_3D_PITCH : 0;
    map.stop();
    // Follow only re-centers from the unlocked state, so unlock first and lock again.
    control.setFollowUserLocation(false);
    control.setFollowUserLocation(true);
    const resetNorth = () => {
      if (Math.abs(map.getBearing()) < 0.2 && Math.abs(map.getPitch() - pitch) < 0.2) return;
      map.easeTo({ bearing: 0, pitch, duration: 450 });
    };
    if (map.isMoving()) map.once('moveend', resetNorth);
    else resetNorth();
  }, [mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapLoaded || !map) return;
    const syncOrientation = () => setCameraShifted(cameraOrientationShifted(map));
    syncOrientation();
    map.on('rotate', syncOrientation);
    map.on('pitch', syncOrientation);
    map.on('moveend', syncOrientation);
    return () => {
      map.off('rotate', syncOrientation);
      map.off('pitch', syncOrientation);
      map.off('moveend', syncOrientation);
    };
  }, [mapLoaded, mapRef]);

  useEffect(() => {
    if (isMobileSheet) return;
    locatePendingRef.current = false;
    locateRetriedRef.current = false;
    setLocatePending(false);
    setUserLocateActive(false);
    setLocateNotice(null);
  }, [isMobileSheet]);

  useEffect(() => {
    if (!locateNotice) return;
    const timer = window.setTimeout(() => setLocateNotice(null), 10000);
    return () => window.clearTimeout(timer);
  }, [locateNotice]);
  // List hover can promote a dot to a photo pin; map hover keeps the marker and floats the card above it.
  const isDotPlace = (placeId: string) =>
    placeId !== selectedPlaceId &&
    !photoPlaceIds.has(placeId) &&
    !(highlightedPlaceId === placeId && previewPlaceId !== placeId);
  // In Between cities, keep walk markers in All but reveal their detailed shape only at a readable scale.
  const suppressWalkGeometry = isWorldMode && mapZoom < WORLD_GEOMETRY_MIN_ZOOM;
  const geometryPlaces = useMemo(
    () =>
      renderedMapPlaces.filter((place) => placeShowsMapGeometry(place, activeCategory, suppressWalkGeometry)),
    [activeCategory, renderedMapPlaces, suppressWalkGeometry]
  );
  const collisionSafeFilteredIds = useMemo(() => {
    const map = mapRef.current;
    if (!map || activeCategory === 'all') return null;

    const occupied: MarkerCollisionBox[] = [];
    const filteredPlaces: CuratedPlace[] = [];

    for (const place of renderedMapPlaces) {
      const selected = place.id === selectedPlaceId;
      if (!selected && place.category !== activeCategory) {
        filteredPlaces.push(place);
        continue;
      }

      const { x, y } = map.project(place.coordinates);
      const promotedToPhoto =
        !selected &&
        (photoPlaceIds.has(place.id) ||
          (highlightedPlaceId === place.id && previewPlaceId !== place.id));
      if (selected) {
        occupied.push({ left: x - 21, right: x + 21, top: y - 21, bottom: y + 21 });
      } else if (promotedToPhoto) {
        occupied.push({ left: x - 40, right: x + 40, top: y - 90, bottom: y + 12 });
      } else {
        occupied.push({ left: x - 9, right: x + 9, top: y - 9, bottom: y + 9 });
      }
    }

    const visibleIds = new Set<string>();
    for (const place of filteredPlaces) {
      const { x, y } = map.project(place.coordinates);
      // The 12px dot gets a small breathing zone so translucent pixels never stack.
      const box = { left: x - 8, right: x + 8, top: y - 8, bottom: y + 8 };
      if (occupied.some((candidate) => markerBoxesOverlap(candidate, box))) continue;
      occupied.push(box);
      visibleIds.add(place.id);
    }
    return visibleIds;
  }, [
    activeCategory,
    highlightedPlaceId,
    mapRef,
    photoPlaceIds,
    previewPlaceId,
    renderedMapPlaces,
    selectedPlaceId
  ]);
  return (
    <div
      className={`v2-map-canvas${isCompactPins ? ' is-compact-pins' : ''}${COMPACT_MARKER_MODE === 'category' ? ' marker-mode-category' : ' marker-mode-neutral'} dot-pin-${DOT_PIN_STYLE}${activeCategory !== 'all' ? ' category-filter-active' : ''}${selectedPlaceId ? ' has-selection' : ''}${isMobileSheet && !cameraShifted ? ' is-camera-aligned' : ''}`}
      role="region"
      aria-label={`Map of curated places in ${activeCity.name}`}>
      {MAPBOX_TOKEN ? (
        <Map
          mapboxAccessToken={MAPBOX_TOKEN}
          mapStyle={MAPBOX_STYLE}
          // Standard defaults to a globe. At the overview zoom that draws a curved horizon and leaves the rest of the view empty.
          projection="mercator"
          initialViewState={{
            longitude: selectedPlace?.coordinates[0] ?? (isWorldMode ? EUROPE_OVERVIEW.center[0] : activeCity.center[0]),
            latitude: selectedPlace?.coordinates[1] ?? (isWorldMode ? EUROPE_OVERVIEW.center[1] : activeCity.center[1]),
            zoom:
              selectedPlace && buildings3d
                ? getPlace3dZoom()
                : selectedPlace
                  ? PLACE_ZOOM
                  : isWorldMode
                    ? EUROPE_OVERVIEW.zoom
                    : CITY_ZOOM,
            pitch: selectedPlace && buildings3d ? PLACE_3D_PITCH : 0,
            bearing: selectedPlace && buildings3d ? PLACE_3D_BEARING : 0,
            padding: getMapPadding()
          }}
          // Allow zooming out to a global view from any guide, search, or Architects session.
          minZoom={2}
          maxZoom={19}
          maxPitch={isMobileSheet && !buildings3d ? 0 : MAP_MAX_PITCH}
          dragRotate
          touchPitch={isMobileSheet && buildings3d}
          fadeDuration={isMobileSheet ? 0 : 150}
          attributionControl={false}
          logoPosition="bottom-right"
          antialias={false}
          failIfMajorPerformanceCaveat={false}
          // Mapbox GL JS sends performance metrics to Mapbox unless told not to.
          performanceMetricsCollection={false}
          reuseMaps
          config={{
            basemap: {
              ...currentBasemap,
              show3dBuildings: buildings3d,
              show3dLandmarks: buildings3d,
              show3dFacades: buildings3d
            }
          }}
          onLoad={(event) => {
            mapRef.current = event.target;
            setMapLoaded(true);
            bindCompassReset(event.target);
            event.target.setPadding(getMapPadding());
            const zoom = event.target.getZoom();
            lastZoomRef.current = zoom;
            updateZoomModes(zoom);
            applied3dObjects.delete(event.target);
            setShow3dObjects(event.target, buildings3dRef.current);
            ensureCustomRoadLabels(event.target);
            ensureCustomPlaceLabels(event.target);
            syncBasemapLabels(event.target, isWorldMode);
            onViewportBounds(readViewportBounds(event.target));
            onMapReady();
            onMapError(null);
          }}
          onMoveEnd={(event) => {
            if (orbitingRef.current) return;
            onViewportBounds(readViewportBounds(event.target));
          }}
          onClick={() => {
            if (orbitingRef.current) {
              // Click during orbit only reclaims the camera — don't close the card.
              stopOrbit();
              return;
            }
            if (suppressCloseOnClickRef.current) {
              suppressCloseOnClickRef.current = false;
              if (suppressCloseTimerRef.current !== null) {
                window.clearTimeout(suppressCloseTimerRef.current);
                suppressCloseTimerRef.current = null;
              }
              return;
            }
            if (isMobileSheet) changeSheetLevel('peek');
            onMapClick();
          }}
          onZoomStart={(event) => {
            // Pinch and wheel set originalEvent. The +/- control does not — threshold
            // crossing in onZoomEnd still picks that up via lastZoomRef.
            if ('originalEvent' in event && event.originalEvent) {
              takeOverCamera();
              isUserZoomingRef.current = true;
              onUserMoveStart();
            }
          }}
          onRotateStart={(event) => {
            if ('originalEvent' in event && event.originalEvent) {
              takeOverCamera();
              onUserMoveStart();
            }
          }}
          onPitchStart={(event) => {
            if ('originalEvent' in event && event.originalEvent) {
              takeOverCamera();
              onUserMoveStart();
            }
          }}
          // onZoom={(event) => {
          //   updateZoomModes(event.viewState.zoom);
          //   const zoom = event.viewState.zoom.toFixed(2);
          //   if (loggedZoomRef.current === zoom) return;
          //   loggedZoomRef.current = zoom;
          //   console.log('zoom', zoom);
          // }}
          onZoomEnd={(event) => {
            syncBasemapLabels(event.target, isWorldMode);
            const zoom = event.viewState.zoom;
            const previousZoom = lastZoomRef.current;
            lastZoomRef.current = zoom;
            updateZoomModes(zoom);
            const crossedInto3d =
              previousZoom !== null && previousZoom < BUILDINGS_3D_MIN_ZOOM && zoom >= BUILDINGS_3D_MIN_ZOOM;
            const crossedOutOf3d =
              previousZoom !== null && previousZoom >= BUILDINGS_3D_MIN_ZOOM && zoom < BUILDINGS_3D_MIN_ZOOM;
            const wasUserZoom = isUserZoomingRef.current;
            isUserZoomingRef.current = false;
            // +/- has no originalEvent; treat mode-threshold crossings as user intent.
            const crossedBelowWorldEnter =
              previousZoom !== null && previousZoom >= WORLD_ENTER_ZOOM && zoom < WORLD_ENTER_ZOOM;
            const crossedAboveCityEnter =
              previousZoom !== null &&
              previousZoom < CITY_ENTER_FROM_WORLD_ZOOM &&
              zoom >= CITY_ENTER_FROM_WORLD_ZOOM;
            const userInitiated =
              wasUserZoom ||
              crossedInto3d ||
              crossedOutOf3d ||
              crossedBelowWorldEnter ||
              crossedAboveCityEnter;
            onZoomSettled?.(zoom, userInitiated);
            // Crossing the 3D band via +/- has no originalEvent on zoomstart; still treat it as user intent.
            if (!userInitiated) return;
            const map = mapRef.current;
            if (!map) return;
            if (buildings3dRef.current && zoom >= BUILDINGS_3D_MIN_ZOOM) {
              // On the phone a pinch often leaves a shallow accidental tilt (touchPitch).
              // Only skip when the camera is already at the designed 3D angle.
              if (map.getPitch() >= PLACE_3D_PITCH - 5) return;
              map.stop();
              map.easeTo({
                pitch: PLACE_3D_PITCH,
                bearing: Math.abs(map.getBearing()) < 1 ? PLACE_3D_BEARING : map.getBearing(),
                duration: 520
              });
              return;
            }
            // Phone stays top-down until the 3D button is on. Leaving the close band, and the
            // desktop overview, also return the camera to flat.
            if (map.getPitch() > 0.5 && (!isMobileSheet || !buildings3dRef.current || crossedOutOf3d)) {
              map.stop();
              map.easeTo(
                crossedOutOf3d || isMobileSheet
                  ? { pitch: 0, bearing: 0, duration: 420 }
                  : { pitch: 0, duration: 180 }
              );
            }
          }}
          onDragStart={() => {
            takeOverCamera();
            onDragStart();
            onUserMoveStart();
            if (isMobileSheet && sheetLevel === 'half' && !selectedPlaceId) changeSheetLevel('peek');
          }}
          onError={(event) => {
            // loaded() is false whenever tiles are in flight, so only errors before the first load are fatal.
            if (!mapRef.current) onMapError(event.error?.message ?? 'The map could not be loaded.');
            else console.warn('Mapbox error', event.error);
          }}>
          <NavigationControl
            position="top-right"
            showCompass
            visualizePitch
          />
          {isMobileSheet ? (
            <LocateControl active={userLocateActive} pending={locatePending} onLocate={requestUserLocation} />
          ) : null}
          <Buildings3DControl
            enabled={buildings3d}
            active={effectiveBuildings3d}
            onToggle={onToggleBuildings3d}
          />
          {isMobileSheet ? (
            <GeolocateControl
              ref={geolocateRef}
              position="top-right"
              showButton={false}
              trackUserLocation
              showUserHeading
              showAccuracyCircle
              positionOptions={{ enableHighAccuracy: false, timeout: 20000, maximumAge: 120000 }}
              fitBoundsOptions={{ maxZoom: 16 }}
              onGeolocate={() => {
                locatePendingRef.current = false;
                locateRetriedRef.current = false;
                setLocatePending(false);
                setLocateNotice(null);
                setUserLocateActive(true);
              }}
              onError={(event) => {
                setUserLocateActive(false);
                const control = geolocateRef.current;
                if (event.code === 1) {
                  locatePendingRef.current = false;
                  setLocatePending(false);
                  setLocateNotice(
                    'Location is blocked. Allow location access to see where you are and which way you face.'
                  );
                  return;
                }
                // Coarse request can still miss. Retry once and accept any recent cached fix.
                if (!locateRetriedRef.current && control) {
                  locateRetriedRef.current = true;
                  if (control._watchState !== 'OFF') control.trigger();
                  control.options.positionOptions = {
                    enableHighAccuracy: false,
                    timeout: 20000,
                    maximumAge: Infinity
                  };
                  if (control.trigger()) {
                    setLocateNotice('Finding your location…');
                    return;
                  }
                }
                locatePendingRef.current = false;
                setLocatePending(false);
                if (control && control._watchState !== 'OFF') control.trigger();
                setLocateNotice('Location is unavailable right now.');
              }}
            />
          ) : null}
          {showOrbitControl ? (
            <OrbitControl
              active={isOrbiting}
              busy={orbitPreparing || landmarkCheckPending}
              busyLabel={landmarkCheckPending && !orbitPreparing ? 'Checking 3D model' : 'Preparing orbit'}
              disabled={landmarkCheckPending && !isOrbiting && !orbitPreparing}
              onToggle={isOrbiting || orbitPreparing ? stopOrbit : resumeOrbit}
            />
          ) : null}
          <AttributionControl position="bottom-right" />
          {showCityPins
            ? guideCities.map((city) => (
                <MapCityMarker key={city.id} city={city} onSelect={onSelectCity} />
              ))
            : null}
          <PlaceGeometryLayers
            mapRef={mapRef}
            places={geometryPlaces}
            selectedPlaceId={selectedPlaceId}
            selectedHasGeometry={selectedHasGeometry}
            highlightedPlaceId={highlightedPlaceId || previewPlaceId}
            hoverBridgeRef={geometryHoverBridgeRef}
            onSelectPlace={onSelectPlace}
            onHoverPlace={handleGeometryHover}
          />
          {renderedMapPlaces.map((place) => {
            const selected = selectedPlaceId === place.id;
            // During the 360 orbit only the selected square stays on the map.
            if (isOrbiting && !selected) return null;
            const highlighted = highlightedPlaceId === place.id || previewPlaceId === place.id;
            const filtered = activeCategory !== 'all' && place.category !== activeCategory && !selected;
            if (filtered && collisionSafeFilteredIds && !collisionSafeFilteredIds.has(place.id)) return null;
            const geometryBacked = placeShowsMapGeometry(place, activeCategory, suppressWalkGeometry);
            const dot = isDotPlace(place.id);
            // Photo pins: hover card replaces the small photo; stem + white square stay.
            const hoverCard = previewPlaceId === place.id && !dot && !geometryBacked;
            return (
              <MapPlaceMarker
                key={place.id}
                place={place}
                selected={selected}
                highlighted={highlighted}
                filtered={filtered}
                dot={dot}
                hoverCard={hoverCard}
                geometryBacked={geometryBacked}
                onSelect={onSelectPlace}
                onHoverChange={handleMarkerHover}
              />
            );
          })}
          {previewPlace && !isOrbiting ? (
            <Popup
              key={previewPlace.id}
              className="v2-map-popup v2-hover-popup"
              anchor="bottom"
              longitude={previewPlace.coordinates[0]}
              latitude={previewPlace.coordinates[1]}
              closeButton={false}
              closeOnClick={false}
              focusAfterOpen={false}
              maxWidth="320px"
              offset={
                placeShowsMapGeometry(previewPlace, activeCategory, suppressWalkGeometry)
                  ? 16
                  : isDotPlace(previewPlace.id)
                    ? 26
                    : // Stem sits ~18px above the white square — card lands where the small photo was.
                      19
              }>
              <div
                className="v2-hover-popup-hit"
                onMouseEnter={() => {
                  geometryHoverBridgeRef.current.popupActive = true;
                  geometryHoverBridgeRef.current.cancelPendingClear();
                  onPreviewHover(previewPlace.id, true, true);
                }}
                onMouseLeave={() => {
                  geometryHoverBridgeRef.current.popupActive = false;
                  geometryHoverBridgeRef.current.clearHover();
                  onPreviewHover(previewPlace.id, false);
                }}>
                <HoverPreview place={previewPlace} onSelect={onSelectPlace} />
              </div>
            </Popup>
          ) : null}
        </Map>
      ) : null}
      {isMobileSheet && locateNotice ? (
        <div
          className="v2-locate-status"
          role="status">
          <span>{locateNotice}</span>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setLocateNotice(null)}>
            <Icon name="close" />
          </button>
        </div>
      ) : null}
    </div>
  );
}
