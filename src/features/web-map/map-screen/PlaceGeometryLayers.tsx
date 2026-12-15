import { useEffect, useMemo, useRef, type MutableRefObject } from 'react';
import type { Map as MapboxMap, MapLayerMouseEvent, MapMouseEvent } from 'mapbox-gl';
import { Layer, Source } from 'react-map-gl/mapbox';
import { placeHasMapGeometry, type CuratedPlace, type PlaceGeometry } from '../places';
import { HOVER_PREVIEW_OPEN_MS } from './config';

const FILL_SOURCE = 'v2-place-geometry-fill-src';
const LINE_SOURCE = 'v2-place-geometry-line-src';
const FILL_LAYER = 'v2-place-geometry-fill';
const LINE_LAYER = 'v2-place-geometry-line';
const LINE_CASING_LAYER = 'v2-place-geometry-line-casing';
const LINE_HIT_LAYER = 'v2-place-geometry-line-hit';

type LngLat = [number, number];

type GeometryFeature = {
  type: 'Feature';
  properties: { placeId: string; kind: 'line' | 'area' };
  geometry: PlaceGeometry | { type: 'MultiLineString'; coordinates: LngLat[][] };
};

function polygonRingsToMultiLine(geometry: PlaceGeometry): { type: 'MultiLineString'; coordinates: LngLat[][] } | null {
  const rings: LngLat[][] = [];
  if (geometry.type === 'Polygon') {
    for (const ring of geometry.coordinates) rings.push(ring as LngLat[]);
  } else if (geometry.type === 'MultiPolygon') {
    for (const polygon of geometry.coordinates) {
      for (const ring of polygon) rings.push(ring as LngLat[]);
    }
  } else {
    return null;
  }
  if (!rings.length) return null;
  return { type: 'MultiLineString', coordinates: rings };
}

function setPlaceFeatureState(
  map: MapboxMap,
  placeId: string,
  state: { selected?: boolean; hover?: boolean }
) {
  for (const source of [FILL_SOURCE, LINE_SOURCE]) {
    try {
      map.setFeatureState({ source, id: placeId }, state);
    } catch {
      // Source may not be ready on the first paint after style load.
    }
  }
}

/** Lets the hover popup cancel/clear geometry hover when the cursor moves onto the card. */
export type GeometryHoverBridge = {
  popupActive: boolean;
  cancelPendingClear: () => void;
  clearHover: () => void;
};

export function PlaceGeometryLayers({
  mapRef,
  places,
  selectedPlaceId,
  selectedHasGeometry,
  highlightedPlaceId,
  hoverBridgeRef,
  onSelectPlace,
  onHoverPlace
}: {
  mapRef: MutableRefObject<MapboxMap | null>;
  places: CuratedPlace[];
  selectedPlaceId: string | null;
  /** True when the open place itself has a line/area — from the selected place, not this layer list. */
  selectedHasGeometry: boolean;
  highlightedPlaceId: string | null;
  hoverBridgeRef?: MutableRefObject<GeometryHoverBridge>;
  onSelectPlace: (place: CuratedPlace) => void;
  onHoverPlace: (placeId: string, hovered: boolean) => void;
}) {
  const placesById = useMemo(() => {
    const map = new Map<string, CuratedPlace>();
    for (const place of places) map.set(place.id, place);
    return map;
  }, [places]);

  const placeIdsRef = useRef<string[]>([]);
  const hoveredPlaceId = useRef<string | null>(null);
  const pendingHoverId = useRef<string | null>(null);
  const notifiedHoverId = useRef<string | null>(null);
  const openHoverTimer = useRef<number | null>(null);
  const clearHoverTimer = useRef<number | null>(null);

  const { fillGeojson, lineGeojson } = useMemo(() => {
    const fillFeatures: GeometryFeature[] = [];
    const lineFeatures: GeometryFeature[] = [];
    const ids: string[] = [];

    // Any open place clears other shapes; a geometry selection keeps only its own.
    const selectionHidesGeometries = Boolean(selectedPlaceId) && !selectedHasGeometry;

    for (const place of places) {
      if (!placeHasMapGeometry(place) || !place.geometry) continue;
      if (selectionHidesGeometries) continue;
      if (selectedHasGeometry && place.id !== selectedPlaceId) continue;
      ids.push(place.id);
      const kind = place.geometryKind === 'area' ? 'area' : 'line';

      if (kind === 'area') {
        fillFeatures.push({
          type: 'Feature',
          properties: { placeId: place.id, kind },
          geometry: place.geometry
        });
        const outline = polygonRingsToMultiLine(place.geometry);
        if (outline) {
          lineFeatures.push({
            type: 'Feature',
            properties: { placeId: place.id, kind },
            geometry: outline
          });
        }
      } else {
        lineFeatures.push({
          type: 'Feature',
          properties: { placeId: place.id, kind },
          geometry: place.geometry
        });
      }
    }

    placeIdsRef.current = ids;
    return {
      fillGeojson: { type: 'FeatureCollection' as const, features: fillFeatures },
      lineGeojson: { type: 'FeatureCollection' as const, features: lineFeatures }
    };
  }, [places, selectedHasGeometry, selectedPlaceId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const setStates = () => {
      for (const placeId of placeIdsRef.current) {
        const selected = placeId === selectedPlaceId;
        const hovered = placeId === highlightedPlaceId && !selected;
        setPlaceFeatureState(map, placeId, { selected, hover: hovered });
      }
    };

    setStates();
    map.once('idle', setStates);
    return () => {
      map.off('idle', setStates);
    };
  }, [highlightedPlaceId, mapRef, selectedPlaceId, fillGeojson, lineGeojson]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    // Hit only fill + wide invisible line — not casing/stroke (width changes on hover
    // and per-layer mouseleave between fill↔outline was flickering the popup).
    const hitLayers = () =>
      [FILL_LAYER, LINE_HIT_LAYER].filter((id) => Boolean(map.getLayer(id)));

    const placeIdAtPoint = (point: MapMouseEvent['point']) => {
      const layers = hitLayers();
      if (!layers.length) return null;
      const feature = map.queryRenderedFeatures(point, { layers })[0] as
        | { properties?: { placeId?: unknown } }
        | undefined;
      const placeId = feature?.properties?.placeId;
      return typeof placeId === 'string' ? placeId : null;
    };

    const cancelPendingOpen = () => {
      if (openHoverTimer.current !== null) {
        window.clearTimeout(openHoverTimer.current);
        openHoverTimer.current = null;
      }
      pendingHoverId.current = null;
    };

    const cancelPendingClear = () => {
      if (clearHoverTimer.current === null) return;
      window.clearTimeout(clearHoverTimer.current);
      clearHoverTimer.current = null;
    };

    const applyHover = (placeId: string | null) => {
      if (hoveredPlaceId.current === placeId) return;
      if (hoveredPlaceId.current) {
        setPlaceFeatureState(map, hoveredPlaceId.current, { hover: false });
      }
      hoveredPlaceId.current = placeId;
      if (placeId) {
        setPlaceFeatureState(map, placeId, { hover: true });
        map.getCanvas().style.cursor = 'pointer';
        return;
      }
      map.getCanvas().style.cursor = '';
      cancelPendingOpen();
      notifiedHoverId.current = null;
      onHoverPlace('', false);
    };

    const setHover = (placeId: string | null) => {
      if (placeId) {
        cancelPendingClear();
        // Stroke can react immediately; the hover card uses the same settle delay as pins.
        if (hoveredPlaceId.current !== placeId) {
          cancelPendingOpen();
          notifiedHoverId.current = null;
          applyHover(placeId);
        }
        if (pendingHoverId.current === placeId || notifiedHoverId.current === placeId) return;
        cancelPendingOpen();
        pendingHoverId.current = placeId;
        openHoverTimer.current = window.setTimeout(() => {
          openHoverTimer.current = null;
          pendingHoverId.current = null;
          if (hoveredPlaceId.current !== placeId) return;
          notifiedHoverId.current = placeId;
          onHoverPlace(placeId, true);
        }, HOVER_PREVIEW_OPEN_MS);
        return;
      }
      // Cursor may be moving onto the hover popup — keep hover while popupActive.
      if (hoverBridgeRef?.current.popupActive) {
        cancelPendingClear();
        return;
      }
      // Brief gaps (segment joins, marker DOM, antialias) — don't drop hover instantly.
      if (clearHoverTimer.current !== null) return;
      clearHoverTimer.current = window.setTimeout(() => {
        clearHoverTimer.current = null;
        if (hoverBridgeRef?.current.popupActive) return;
        applyHover(null);
      }, 160);
    };

    if (hoverBridgeRef) {
      hoverBridgeRef.current.cancelPendingClear = cancelPendingClear;
      hoverBridgeRef.current.clearHover = () => {
        cancelPendingClear();
        cancelPendingOpen();
        applyHover(null);
      };
    }

    const silenceGeometryHover = () => {
      cancelPendingClear();
      cancelPendingOpen();
      if (!hoveredPlaceId.current) return;
      setPlaceFeatureState(map, hoveredPlaceId.current, { hover: false });
      hoveredPlaceId.current = null;
      notifiedHoverId.current = null;
      map.getCanvas().style.cursor = '';
      // Do not call onHoverPlace(false) — a pin/popup owns the preview now.
    };

    const onMove = (event: MapMouseEvent) => {
      // Pins/popups sit above the canvas; never let a polygon under them keep hover.
      const dom = event.originalEvent;
      if (dom && typeof document.elementFromPoint === 'function') {
        const top = document.elementFromPoint(dom.clientX, dom.clientY);
        if (top?.closest('.v2-pin-body, .v2-pin-point, .v2-pin.is-dot, .v2-hover-popup, .mapboxgl-popup')) {
          silenceGeometryHover();
          return;
        }
      }
      setHover(placeIdAtPoint(event.point));
    };
    const onLeaveMap = () => setHover(null);
    const onClick = (event: MapLayerMouseEvent) => {
      const placeId = placeIdAtPoint(event.point);
      if (!placeId) return;
      const place = placesById.get(placeId);
      if (!place) return;
      event.preventDefault();
      onSelectPlace(place);
    };

    map.on('mousemove', onMove);
    map.on('mouseout', onLeaveMap);
    for (const id of [FILL_LAYER, LINE_HIT_LAYER]) {
      map.on('click', id, onClick);
    }

    return () => {
      cancelPendingClear();
      cancelPendingOpen();
      notifiedHoverId.current = null;
      if (hoverBridgeRef) {
        hoverBridgeRef.current.cancelPendingClear = () => undefined;
        hoverBridgeRef.current.clearHover = () => undefined;
        hoverBridgeRef.current.popupActive = false;
      }
      map.off('mousemove', onMove);
      map.off('mouseout', onLeaveMap);
      for (const id of [FILL_LAYER, LINE_HIT_LAYER]) {
        map.off('click', id, onClick);
      }
      map.getCanvas().style.cursor = '';
      if (hoveredPlaceId.current) {
        setPlaceFeatureState(map, hoveredPlaceId.current, { hover: false });
        hoveredPlaceId.current = null;
      }
    };
  }, [hoverBridgeRef, mapRef, onHoverPlace, onSelectPlace, placesById]);

  if (!fillGeojson.features.length && !lineGeojson.features.length) return null;

  return (
    <>
      <Source id={FILL_SOURCE} type="geojson" data={fillGeojson} promoteId="placeId">
        <Layer
          id={FILL_LAYER}
          type="fill"
          paint={{
            'fill-color': '#ffffff',
            'fill-opacity': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              0.4,
              ['boolean', ['feature-state', 'hover'], false],
              0.42,
              0.14
            ]
          }}
        />
      </Source>
      <Source id={LINE_SOURCE} type="geojson" data={lineGeojson} promoteId="placeId">
        <Layer
          id={LINE_HIT_LAYER}
          type="line"
          layout={{
            'line-cap': 'round',
            'line-join': 'round'
          }}
          paint={{
            'line-color': '#ffffff',
            'line-opacity': 0,
            // Keep hit width stable (do not grow on hover) so the cursor never "falls through".
            'line-width': 28
          }}
        />
        {/* Dark casing so pale strokes stay readable on both light and dark basemaps. */}
        <Layer
          id={LINE_CASING_LAYER}
          type="line"
          layout={{
            'line-cap': 'round',
            'line-join': 'round'
          }}
          paint={{
            'line-color': '#0c0c0c',
            'line-opacity': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              0.7,
              ['boolean', ['feature-state', 'hover'], false],
              0.68,
              ['match', ['get', 'kind'], 'area', 0.32, 0.5]
            ],
            // Keep stroke widths stable on hover — opacity alone signals state (less visual flicker).
            'line-width': [
              'match',
              ['get', 'kind'],
              'area',
              ['case', ['boolean', ['feature-state', 'selected'], false], 3.25, 2.5],
              ['case', ['boolean', ['feature-state', 'selected'], false], 8.5, 6]
            ]
          }}
        />
        <Layer
          id={LINE_LAYER}
          type="line"
          layout={{
            'line-cap': 'round',
            'line-join': 'round'
          }}
          paint={{
            'line-color': '#ffffff',
            'line-opacity': [
              'case',
              ['boolean', ['feature-state', 'selected'], false],
              0.92,
              ['boolean', ['feature-state', 'hover'], false],
              1,
              ['match', ['get', 'kind'], 'area', 0.55, 0.88]
            ],
            'line-width': [
              'match',
              ['get', 'kind'],
              'area',
              ['case', ['boolean', ['feature-state', 'selected'], false], 1.6, 1.25],
              ['case', ['boolean', ['feature-state', 'selected'], false], 5.25, 3.75]
            ]
          }}
        />
      </Source>
    </>
  );
}
