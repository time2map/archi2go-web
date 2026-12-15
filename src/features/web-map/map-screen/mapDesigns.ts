import type { Map as MapboxMap } from 'mapbox-gl';
import surveyMapLutDataUrl from './assets/survey-map-lut.png?inline';
import { MAPBOX_STYLE } from './config';

const surveyMapLut = surveyMapLutDataUrl.replace(/^data:image\/png;base64,/, '');
const STREETS_SOURCE_ID = 'archi2go-streets';
const ROAD_LABEL_LAYER_ID = 'archi2go-road-labels';
const COUNTRY_LABEL_LAYER_ID = 'archi2go-country-labels';
const CAPITAL_LABEL_LAYER_ID = 'archi2go-capital-labels';
const CITY_LABEL_LAYER_ID = 'archi2go-city-labels';

const PLACE_LABEL_LAYERS = [COUNTRY_LABEL_LAYER_ID, CAPITAL_LABEL_LAYER_ID, CITY_LABEL_LAYER_ID] as const;

const placeLabelPaint = {
  'text-color': 'rgba(241, 239, 233, 0.55)',
  'text-halo-color': 'rgba(18, 18, 18, 0.88)',
  'text-halo-width': 1,
  'text-halo-blur': 0.6
} as const;

const standardChrome = {
  font: 'DIN Pro',
  colorModePointOfInterestLabels: 'single',
  showPointOfInterestLabels: false,
  densityPointOfInterestLabels: 1,
  showPlaceLabels: false,
  showRoadLabels: false,
  showPedestrianRoads: false,
  showHdRoads: false,
  showTransitLabels: false,
  showAdminBoundaries: false,
  showLandmarkIcons: false,
  showLandmarkIconLabels: false,
  showIndoor: true,
  showIndoorLabels: true,
  show3dBuildings: true,
  show3dLandmarks: true,
  show3dTrees: false,
  show3dFacades: true
} as const;

export const SURVEY_MAP_DESIGN = {
  id: 'survey',
  label: 'Survey',
  style: MAPBOX_STYLE,
  basemap: {
    ...standardChrome,
    lightPreset: 'dawn',
    theme: 'custom',
    'theme-data': surveyMapLut,
    colorLand: '#242424',
    colorWater: '#171717',
    colorGreenspace: '#2c2c2c',
    colorCommercial: '#242424',
    colorEducation: '#242424',
    colorMedical: '#242424',
    colorIndustrial: '#242424',
    colorRoads: '#444444',
    colorTrunks: '#444444',
    colorMotorways: '#444444',
    colorHdRoads: '#444444',
    colorBuildings: 'rgb(109, 109, 109)',
    colorPlaceLabels: 'rgba(241, 239, 233, 0.52)',
    colorRoadLabels: 'rgba(255, 255, 255, 0.43)',
    colorPointOfInterestLabels: 'rgba(255, 255, 255, 0.7)'
  }
} as const;

function ensureStreetsSource(map: MapboxMap) {
  if (map.getSource(STREETS_SOURCE_ID)) return;
  map.addSource(STREETS_SOURCE_ID, {
    type: 'vector',
    url: 'mapbox://mapbox.mapbox-streets-v8'
  });
}

export function ensureCustomRoadLabels(map: MapboxMap) {
  ensureStreetsSource(map);
  if (map.getLayer(ROAD_LABEL_LAYER_ID)) return;
  map.addLayer({
    id: ROAD_LABEL_LAYER_ID,
    type: 'symbol',
    source: STREETS_SOURCE_ID,
    'source-layer': 'road',
    slot: 'top',
    minzoom: 11.5,
    filter: [
      'all',
      ['==', ['geometry-type'], 'LineString'],
      ['has', 'name'],
      [
        'any',
        [
          'match',
          ['get', 'class'],
          ['motorway', 'trunk', 'primary', 'secondary', 'tertiary'],
          true,
          false
        ],
        ['>=', ['coalesce', ['get', 'len'], 0], 140]
      ]
    ],
    layout: {
      'symbol-placement': 'line',
      'symbol-spacing': 720,
      'text-field': ['get', 'name'],
      'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
      'text-size': ['interpolate', ['linear'], ['zoom'], 11.5, 10, 15, 12, 18, 14],
      'text-letter-spacing': 0.025,
      'text-max-angle': 35,
      'text-padding': 28,
      'text-keep-upright': true,
      'text-pitch-alignment': 'viewport',
      'text-rotation-alignment': 'map'
    },
    paint: {
      'text-color': SURVEY_MAP_DESIGN.basemap.colorRoadLabels,
      'text-halo-color': 'rgba(24, 24, 24, 0.82)',
      'text-halo-width': 0.8,
      'text-halo-blur': 0.6
    }
  });
}

/**
 * Sparse Between cities labels: countries + capitals at overview, major cities only when closer.
 * States, towns, neighbourhoods stay out to avoid the Standard place-label clutter.
 */
export function ensureCustomPlaceLabels(map: MapboxMap) {
  ensureStreetsSource(map);

  if (!map.getLayer(COUNTRY_LABEL_LAYER_ID)) {
    map.addLayer({
      id: COUNTRY_LABEL_LAYER_ID,
      type: 'symbol',
      source: STREETS_SOURCE_ID,
      'source-layer': 'place_label',
      slot: 'top',
      minzoom: 1,
      maxzoom: 7.5,
      filter: [
        'all',
        ['==', ['get', 'class'], 'country'],
        ['match', ['get', 'worldview'], ['all', 'US'], true, false],
        ['<=', ['get', 'filterrank'], 2]
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
        'text-transform': 'uppercase',
        'text-letter-spacing': 0.08,
        'text-max-width': 8,
        'text-padding': 36,
        'text-allow-overlap': false,
        'text-size': [
          'interpolate',
          ['linear'],
          ['zoom'],
          1,
          ['step', ['get', 'symbolrank'], 11, 3, 10, 5, 9],
          5,
          ['step', ['get', 'symbolrank'], 15, 3, 13, 5, 11]
        ]
      },
      paint: {
        ...placeLabelPaint,
        'text-opacity': ['interpolate', ['linear'], ['zoom'], 6.2, 1, 7.5, 0]
      }
    });
  }

  if (!map.getLayer(CAPITAL_LABEL_LAYER_ID)) {
    map.addLayer({
      id: CAPITAL_LABEL_LAYER_ID,
      type: 'symbol',
      source: STREETS_SOURCE_ID,
      'source-layer': 'place_label',
      slot: 'top',
      minzoom: 3.2,
      filter: [
        'all',
        ['==', ['get', 'class'], 'settlement'],
        ['==', ['get', 'capital'], 2],
        ['match', ['get', 'worldview'], ['all', 'US'], true, false]
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['DIN Pro Medium', 'Arial Unicode MS Regular'],
        'text-offset': [0, 0.2],
        'text-anchor': 'top',
        'text-padding': 28,
        'text-allow-overlap': false,
        'text-size': ['interpolate', ['linear'], ['zoom'], 3.2, 10, 6, 12, 10, 13]
      },
      paint: placeLabelPaint
    });
  }

  if (!map.getLayer(CITY_LABEL_LAYER_ID)) {
    map.addLayer({
      id: CITY_LABEL_LAYER_ID,
      type: 'symbol',
      source: STREETS_SOURCE_ID,
      'source-layer': 'place_label',
      slot: 'top',
      // Closer than overview: major cities only, still sparse.
      minzoom: 6.5,
      filter: [
        'all',
        ['==', ['get', 'class'], 'settlement'],
        ['==', ['get', 'type'], 'city'],
        ['!=', ['get', 'capital'], 2],
        ['<=', ['get', 'filterrank'], 1],
        ['match', ['get', 'worldview'], ['all', 'US'], true, false]
      ],
      layout: {
        'text-field': ['coalesce', ['get', 'name_en'], ['get', 'name']],
        'text-font': ['DIN Pro Regular', 'Arial Unicode MS Regular'],
        'text-padding': 24,
        'text-allow-overlap': false,
        'text-size': ['interpolate', ['linear'], ['zoom'], 6.5, 10, 9, 12, 12, 13]
      },
      paint: {
        ...placeLabelPaint,
        'text-color': 'rgba(241, 239, 233, 0.48)'
      }
    });
  }
}

/** City mode keeps quiet street names; Between cities hides them to leave room for place labels. */
export function syncRoadLabelVisibility(map: MapboxMap, visible: boolean) {
  if (!map.getLayer(ROAD_LABEL_LAYER_ID)) return;
  const next = visible ? 'visible' : 'none';
  if (map.getLayoutProperty(ROAD_LABEL_LAYER_ID, 'visibility') === next) return;
  map.setLayoutProperty(ROAD_LABEL_LAYER_ID, 'visibility', next);
}

/** Custom country / capital / city labels only in Between cities. */
export function syncWorldPlaceLabelVisibility(map: MapboxMap, worldMode: boolean) {
  const next = worldMode ? 'visible' : 'none';
  for (const id of PLACE_LABEL_LAYERS) {
    if (!map.getLayer(id)) continue;
    if (map.getLayoutProperty(id, 'visibility') === next) continue;
    map.setLayoutProperty(id, 'visibility', next);
  }
}
