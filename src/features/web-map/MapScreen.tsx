import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Ref
} from 'react';
import { flushSync } from 'react-dom';
import type { Map as MapboxMap } from 'mapbox-gl';
import '@fontsource-variable/instrument-sans/wdth.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import './design-two.css';

import {
  CityNotFoundError,
  WORLD_CITY_ID,
  loadArchitect,
  loadAggregatePlaces,
  loadArchitects,
  loadCity,
  loadCitySummaries,
  loadFeaturedArchitects,
  loadPlace,
  loadWorld,
  searchPlaces,
  type ArchitectSummary
} from './data/cityData';
import {
  EUROPE_OVERVIEW,
  placeHasCoordinates,
  type CitySummary,
  type CuratedCity,
  type CuratedPlace
} from './places';
import {
  BUILDINGS_3D_MIN_ZOOM,
  BUILDINGS_3D_STORAGE_KEY,
  CITY_STORAGE_KEY,
  ARCHITECTS_MODE_ID,
  CITY_ENTER_FROM_WORLD_RADIUS_KM,
  CITY_ENTER_FROM_WORLD_ZOOM,
  CITY_ZOOM,
  COMPACT_PIN_ZOOM,
  DEFAULT_CATEGORY,
  WORLD_CITY_PINS_ZOOM,
  WORLD_ENTER_ZOOM,
  FILTERS,
  HOVER_PREVIEW_OPEN_MS,
  HOVER_PREVIEW_QUERY,
  MAP_MAX_PITCH,
  MAPBOX_TOKEN,
  MAX_PHOTO_PINS,
  MOBILE_QUERY_WIDTH,
  PLACE_3D_BEARING,
  PLACE_3D_PITCH,
  PLACE_ZOOM,
  readPreviewLoading,
  type CategoryFilter,
  type MapViewportBounds,
  type SheetLevel
} from './map-screen/config';
import { isKeyboardNavigation } from './map-screen/inputModality';
import { nearestCityId } from './map-screen/cityLocation';
import { MapCanvas } from './map-screen/MapCanvas';
import {
  foldArchitectName,
  matchArchitectCollection,
  type ArchitectCollection
} from './map-screen/architectFixtures';
import { suggestCities } from './map-screen/citySuggest';
import { GlobalSearchPanel } from './map-screen/GlobalSearchPanel';
import {
  groupHits,
  type GlobalPlaceHit,
  type GlobalPlaceSearchResult
} from './map-screen/globalPlaceSearch';
import { resolvePlaceSearch } from './map-screen/placeSearch';
import {
  focusCityCamera,
  focusPlaceCamera,
  focusWorldCamera,
  getMapPadding,
  getPlace3dZoom,
  getVisibleMapBounds,
  isPlaceInsideBounds,
  pickPhotoPlaceIds,
  setPaddingKeepingView,
  setDesktopGlobalSearchActive,
  setShow3dObjects
} from './map-screen/mapCamera';
import { AboutDialog, ContactDialog } from './map-screen/AppMenu';
import { PhotoLightbox } from './map-screen/PhotoLightbox';
import { PlacesSidebar } from './map-screen/PlacesSidebar';
import {
  cityPath,
  parseRoute,
  placePath,
  readArchitectsRoute,
  requestedCityId,
  withArchitectsQuery,
  type ArchitectsRoute
} from './map-screen/routes';
import { Icon, PreviewLoadingContext } from './map-screen/ui';
import { useMobileSheet } from './map-screen/useMobileSheet';

type CameraSnapshot = {
  center: [number, number];
  zoom: number;
  pitch: number;
  bearing: number;
};

const EMPTY_GLOBAL_SEARCH: GlobalPlaceSearchResult = {
  status: 'empty',
  hits: [],
  groups: [],
  architects: []
};

/** Phone layout always starts flat. Desktop keeps the saved choice, and defaults to 3D. */
function initialBuildings3d() {
  if (window.innerWidth < MOBILE_QUERY_WIDTH) return false;
  const stored = localStorage.getItem(BUILDINGS_3D_STORAGE_KEY);
  if (stored === 'on') return true;
  if (stored === 'off') return false;
  return true;
}

function readCamera(map: MapboxMap): CameraSnapshot {
  const center = map.getCenter();
  return { center: [center.lng, center.lat], zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
}

type HistoryMode = 'push' | 'replace' | 'none';

function writeHistory(mode: HistoryMode, href: string, state: object) {
  if (mode === 'none') return;
  const current = `${window.location.pathname}${window.location.search}`;
  if (current === href) return;
  window.history[mode === 'replace' ? 'replaceState' : 'pushState'](state, '', href);
}

function architectsHref(path: string, session: ArchitectsRoute) {
  return withArchitectsQuery(path, session);
}

function describeLoadError(error: unknown) {
  if (error instanceof CityNotFoundError) return error.message;
  return navigator.onLine ? 'The guide server did not respond.' : 'You appear to be offline.';
}

/** Shell used when the API is down — map UI stays up; guides fill in after Retry. */
function emptyBootCity(id = WORLD_CITY_ID): CuratedCity {
  return {
    id,
    name: id === WORLD_CITY_ID ? 'Between cities' : id,
    country: id === WORLD_CITY_ID ? 'Worldwide' : 'Europe',
    updated: '',
    placeCount: 0,
    art: '#1a1a18',
    center: EUROPE_OVERVIEW.center,
    places: []
  };
}

function emptyGuideFromSummary(summary: CitySummary): CuratedCity {
  return { ...summary, places: [] };
}

function placesInCategory(places: CuratedPlace[], category: CategoryFilter): CuratedPlace[] {
  return category === 'all' ? places : places.filter((place) => place.category === category);
}

/** Recount the fixed Top-10 from the places currently in scope. The bureau list itself stays intact. */
function withScopedProjectCounts(featured: ArchitectSummary[], places: CuratedPlace[]): ArchitectSummary[] {
  const counts = new Map(featured.map((architect) => [architect.id, 0]));
  for (const place of places) {
    const seen = new Set<string>();
    for (const credit of place.architects ?? []) {
      if (!counts.has(credit.id) || seen.has(credit.id)) continue;
      seen.add(credit.id);
      counts.set(credit.id, (counts.get(credit.id) ?? 0) + 1);
    }
  }
  return featured.map((architect) => ({
    ...architect,
    projectCount: counts.get(architect.id) ?? 0
  }));
}

/** Full city/world guides only — rejects 1-place stubs from architect/search hydrate. */
function isCityGuideComplete(
  guide: CuratedCity | null | undefined,
  cityId: string,
  cities: CitySummary[]
): guide is CuratedCity {
  if (!guide || guide.id !== cityId || guide.places.length === 0) return false;
  if (cityId === WORLD_CITY_ID) {
    return guide.places.length >= Math.max(1, guide.placeCount);
  }
  const summaryCount = cities.find((entry) => entry.id === cityId)?.placeCount;
  const expected = summaryCount != null && summaryCount > 0 ? summaryCount : guide.placeCount;
  return expected > 0 && guide.places.length >= expected;
}

export function MapScreen() {
  const [data, setData] = useState<{ cities: CitySummary[]; initialCity: CuratedCity } | null>(null);
  const [bootError, setBootError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    setBootError(null);
    // Home screen is Between cities; deep links (`/madrid`, …) still win.
    const isRootPath = window.location.pathname === '/';
    const requested = isRootPath ? WORLD_CITY_ID : requestedCityId();
    if (requested) (requested === WORLD_CITY_ID ? loadWorld() : loadCity(requested)).catch(() => undefined);

    const adopt = (cities: CitySummary[], initialCity: CuratedCity) => {
      if (cancelled) return;
      setBootError(null);
      setData({ cities, initialCity });
    };

    const softFail = (reason: unknown, cities: CitySummary[], cityId: string) => {
      if (cancelled) return;
      const summary = cities.find((entry) => entry.id === cityId);
      setBootError(describeLoadError(reason));
      setData((current) => {
        if (current && current.initialCity.places.length > 0) return current;
        return {
          cities,
          initialCity: summary ? emptyGuideFromSummary(summary) : emptyBootCity(cityId)
        };
      });
    };

    loadCitySummaries()
      .then(async (cities) => {
        if (cities.length === 0) throw new Error('No city guides found.');
        const guideIds = [...cities.map((city) => city.id), WORLD_CITY_ID];
        let { cityId } = parseRoute(guideIds, WORLD_CITY_ID);

        try {
          if (isRootPath) {
            cityId = WORLD_CITY_ID;
            adopt(cities, await loadWorld());
            return;
          }

          const initialCity = cityId === WORLD_CITY_ID ? await loadWorld() : await loadCity(cityId);
          adopt(cities, initialCity);
        } catch (reason: unknown) {
          softFail(reason, cities, cityId);
        }
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setBootError(describeLoadError(reason));
        setData((current) => current ?? { cities: [], initialCity: emptyBootCity() });
      });
    return () => {
      cancelled = true;
    };
  }, [attempt]);

  if (!data) {
    return (
      <main className="design-variant-two">
        <div
          className="v2-loading"
          role="status">
          <span /> Loading guide…
        </div>
      </main>
    );
  }

  return (
    <MapScreenContent
      key={`${data.initialCity.id}:${data.cities.length}:${data.initialCity.places.length}`}
      cities={data.cities}
      initialCity={data.initialCity}
      bootError={bootError}
      onRetryBoot={() => setAttempt((value) => value + 1)}
    />
  );
}

function MapScreenContent({
  cities,
  initialCity,
  bootError,
  onRetryBoot
}: {
  cities: CitySummary[];
  initialCity: CuratedCity;
  bootError: string | null;
  onRetryBoot: () => void;
}) {
  const cityIds = useMemo(() => [...cities.map((city) => city.id), WORLD_CITY_ID], [cities]);
  /** Invalid / missing city routes fall back to Between cities (home). */
  const fallbackCityId = WORLD_CITY_ID;
  const previewLoading = useMemo(readPreviewLoading, []);
  const loadingMode = useMemo(() => {
    const value = new URLSearchParams(window.location.search).get('loading');
    if (value === 'cities') return 'cities' as const;
    if (value === 'photos') return 'photos' as const;
    if (value === 'list') return 'list' as const;
    return previewLoading ? ('all' as const) : ('off' as const);
  }, [previewLoading]);
  const initialRoute = useMemo(() => {
    const route = parseRoute(cityIds, fallbackCityId);
    const placeExists = initialCity.places.some((place) => place.id === route.placeId);
    return {
      cityId: initialCity.id,
      placeId: route.architects.open ? null : placeExists ? route.placeId : null,
      architects: route.architects
    };
  }, []);
  const mapRef = useRef<MapboxMap | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const [cityCache, setCityCache] = useState<Record<string, CuratedCity>>(() => ({ [initialCity.id]: initialCity }));
  const cityCacheRef = useRef(cityCache);
  cityCacheRef.current = cityCache;
  const [loadingCityId, setLoadingCityId] = useState<string | null>(null);
  const [cityLoadError, setCityLoadError] = useState<string | null>(null);
  const cityRequestRef = useRef(0);
  const [activeCityId, setActiveCityId] = useState(initialRoute.cityId);
  const activeCityIdRef = useRef(activeCityId);
  activeCityIdRef.current = activeCityId;
  const [selectedPlaceId, setSelectedPlaceId] = useState<string | null>(initialRoute.placeId);
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>(() => {
    const place = initialRoute.placeId
      ? initialCity.places.find((candidate) => candidate.id === initialRoute.placeId)
      : null;
    if (!place) return DEFAULT_CATEGORY;
    // Between cities hides Walk below city zoom; a walk deep link opens in the default filter.
    if (
      place.category === 'walk' &&
      initialCity.id === WORLD_CITY_ID &&
      EUROPE_OVERVIEW.zoom < CITY_ZOOM
    ) {
      return DEFAULT_CATEGORY;
    }
    return place.category;
  });
  const [query, setQuery] = useState('');
  // Overlay under the map search input: list or compact card. Left guide stays put.
  const [searchPanelOpen, setSearchPanelOpen] = useState(false);
  const [committedSearch, setCommittedSearch] = useState<{ query: string; hits: GlobalPlaceHit[] } | null>(
    null
  );
  const [globalSelectedKey, setGlobalSelectedKey] = useState<string | null>(null);
  const globalSelectedKeyRef = useRef<string | null>(null);
  globalSelectedKeyRef.current = globalSelectedKey;
  const [globalHighlightedKey, setGlobalHighlightedKey] = useState<string | null>(null);
  // Search hit opened as left PlaceDetail; Back restores the results list on the right.
  const [searchReading, setSearchReading] = useState(false);
  const deferredQuery = useDeferredValue(query);
  const hasSearchQuery = Boolean(query.trim());
  const [globalSearch, setGlobalSearch] = useState<GlobalPlaceSearchResult>(EMPTY_GLOBAL_SEARCH);
  const [globalSearchLoading, setGlobalSearchLoading] = useState(false);
  const [globalSearchError, setGlobalSearchError] = useState<string | null>(null);
  const [globalSearchRetry, setGlobalSearchRetry] = useState(0);
  const globalSearchActive = searchPanelOpen || searchReading;
  const globalSearchActiveRef = useRef(globalSearchActive);
  globalSearchActiveRef.current = globalSearchActive;
  const [featuredBureaus, setFeaturedBureaus] = useState<ArchitectSummary[]>([]);
  const [featuredBureausLoading, setFeaturedBureausLoading] = useState(true);
  const [featuredBureausError, setFeaturedBureausError] = useState<string | null>(null);
  const [worldScopedFeatured, setWorldScopedFeatured] = useState<ArchitectSummary[] | null>(null);
  const [worldScopedFeaturedLoading, setWorldScopedFeaturedLoading] = useState(false);
  const [featuredScopePlaces, setFeaturedScopePlaces] = useState<CuratedPlace[] | null>(null);
  const [featuredScopeLoading, setFeaturedScopeLoading] = useState(false);
  const [selectedBureaus, setSelectedBureaus] = useState<ArchitectSummary[]>([]);
  const [bureauFilterHits, setBureauFilterHits] = useState<GlobalPlaceHit[]>([]);
  const [bureauFilterLoading, setBureauFilterLoading] = useState(false);
  const [bureauFilterError, setBureauFilterError] = useState<string | null>(null);
  const selectedBureauIds = useMemo(() => selectedBureaus.map((bureau) => bureau.id), [selectedBureaus]);
  const bureauFilterActive = selectedBureauIds.length > 0;
  const architectsRouteRef = useRef(readArchitectsRoute());
  const [architectsOpen, setArchitectsOpen] = useState(() => architectsRouteRef.current.open);
  const [architectCatalog, setArchitectCatalog] = useState<ArchitectCollection[]>([]);
  const [architectCatalogLoading, setArchitectCatalogLoading] = useState(
    () => architectsRouteRef.current.open
  );
  const [architectProjectsLoading, setArchitectProjectsLoading] = useState(
    () => Boolean(architectsRouteRef.current.open && architectsRouteRef.current.architectId)
  );
  const architectCatalogRequestRef = useRef(0);
  const architectDetailRequestRef = useRef(0);
  const [architectQuery, setArchitectQuery] = useState('');
  const [selectedArchitectId, setSelectedArchitectId] = useState<string | null>(
    () => architectsRouteRef.current.architectId
  );
  const [architectProjectKey, setArchitectProjectKey] = useState<string | null>(null);
  const architectProjectKeyRef = useRef<string | null>(null);
  architectProjectKeyRef.current = architectProjectKey;
  const [architectHighlightedKey, setArchitectHighlightedKey] = useState<string | null>(null);
  const [filterArchitectByArea, setFilterArchitectByArea] = useState(false);
  const [architectAreaBounds, setArchitectAreaBounds] = useState<MapViewportBounds | null>(null);
  const architectsOpenRef = useRef(architectsOpen);
  architectsOpenRef.current = architectsOpen;
  const selectedArchitectIdRef = useRef(selectedArchitectId);
  selectedArchitectIdRef.current = selectedArchitectId;
  /** True when Architects was opened from a city-guide place credit (Back exits to the guide list). */
  const architectsEnteredFromGuideRef = useRef(false);
  const filterArchitectByAreaRef = useRef(filterArchitectByArea);
  filterArchitectByAreaRef.current = filterArchitectByArea;

  const architectsSession = useMemo<ArchitectsRoute>(
    () => ({ open: architectsOpen, architectId: selectedArchitectId }),
    [architectsOpen, selectedArchitectId]
  );

  // Keep `?architects=1` / `?architect=<id>` in sync with the explore mode.
  useEffect(() => {
    const path = window.location.pathname;
    const href = architectsHref(path, architectsSession);
    const current = `${window.location.pathname}${window.location.search}`;
    if (current === href) return;
    window.history.replaceState(window.history.state, '', href);
  }, [architectsSession]);
  /** Skip live area-filter sync during programmatic architect camera moves (fitBounds / flyTo). */
  const skipArchitectBoundsSyncRef = useRef(false);
  const [mapReady, setMapReady] = useState(false);
  const [mapViewportBounds, setMapViewportBounds] = useState<MapViewportBounds | null>(null);
  // Between cities only: null = all places; set = filter list/map to that area.
  const [resultBounds, setResultBounds] = useState<MapViewportBounds | null>(null);
  const resultBoundsRef = useRef(resultBounds);
  resultBoundsRef.current = resultBounds;
  const [resultsVersion, setResultsVersion] = useState(0);
  /** Camera before a search place card fly-to; restored only on Back to results (not city-guide All places). */
  const searchReturnCameraRef = useRef<CameraSnapshot | null>(null);
  /** After Explore city guide, Back to results must not yank the map back to the pre-hit view. */
  const searchExploredCityRef = useRef(false);
  // The list order at the moment a card opened; Previous / Next walk it even if the live list changes.
  const [sequence, setSequence] = useState<{ ids: string[]; label: string } | null>(null);
  const [mapError, setMapError] = useState<string | null>(null);
  const [isOnline, setIsOnline] = useState(true);
  const [isCompactPins, setIsCompactPins] = useState(
    () => (initialRoute.placeId ? PLACE_ZOOM : CITY_ZOOM) < COMPACT_PIN_ZOOM
  );
  const [lightbox, setLightbox] = useState<{ place: CuratedPlace; index: number } | null>(null);
  const [aboutOpen, setAboutOpen] = useState(false);
  const [contactOpen, setContactOpen] = useState(
    () => new URLSearchParams(window.location.search).get('contact') === '1'
  );
  const closeAbout = useCallback(() => setAboutOpen(false), []);
  const closeContact = useCallback(() => {
    setContactOpen(false);
    const url = new URL(window.location.href);
    if (!url.searchParams.has('contact')) return;
    url.searchParams.delete('contact');
    window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`);
  }, []);
  const [previewPlaceId, setPreviewPlaceId] = useState<string | null>(null);
  const [highlightedPlaceId, setHighlightedPlaceId] = useState<string | null>(null);
  /** After Explore city guide: scroll the place grid to this card once the list mounts. */
  const [scrollToPlaceId, setScrollToPlaceId] = useState<string | null>(null);
  const [buildings3d, setBuildings3d] = useState(initialBuildings3d);
  // Only the threshold matters for rendering; storing the raw zoom re-rendered every marker each frame.
  const [atBuildingsZoom, setAtBuildingsZoom] = useState(() => Boolean(initialRoute.placeId));
  const [mapZoom, setMapZoom] = useState(() =>
    initialRoute.placeId
      ? PLACE_ZOOM
      : initialCity.id === WORLD_CITY_ID
        ? EUROPE_OVERVIEW.zoom
        : CITY_ZOOM
  );
  const zoomModesRef = useRef({ buildings: atBuildingsZoom, compactPins: isCompactPins });
  const buildings3dRef = useRef(buildings3d);
  buildings3dRef.current = buildings3d;
  const isUserZoomingRef = useRef(false);
  const updateZoomModes = useCallback((zoom: number) => {
    setMapZoom(zoom);
    const nextBuildings = zoom >= BUILDINGS_3D_MIN_ZOOM;
    const nextCompactPins = zoom < COMPACT_PIN_ZOOM;
    if (zoomModesRef.current.buildings !== nextBuildings) {
      zoomModesRef.current.buildings = nextBuildings;
      setAtBuildingsZoom(nextBuildings);
    }
    if (zoomModesRef.current.compactPins !== nextCompactPins) {
      zoomModesRef.current.compactPins = nextCompactPins;
      setIsCompactPins(nextCompactPins);
    }
  }, []);
  const selectedPlaceRef = useRef<CuratedPlace | null>(null);
  const lastSelectedIdRef = useRef<string | null>(initialRoute.placeId);
  const effectiveBuildings3d = buildings3d && atBuildingsZoom;
  const closeLightbox = useCallback(() => setLightbox(null), []);

  const sheet = useMobileSheet();
  const {
    isMobileSheet,
    sheetLevel,
    isMobileSheetRef,
    mainRef,
    viewport,
    mainStyle,
    changeSheetLevel
  } = sheet;
  const sheetLevelRef = useRef(sheetLevel);
  sheetLevelRef.current = sheetLevel;

  useEffect(() => {
    const controller = new AbortController();
    setFeaturedBureausLoading(true);
    setFeaturedBureausError(null);
    loadFeaturedArchitects(controller.signal)
      .then((architects) => {
        setFeaturedBureaus(architects);
        setFeaturedBureausLoading(false);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setFeaturedBureaus([]);
        setFeaturedBureausLoading(false);
        setFeaturedBureausError(reason instanceof Error ? reason.message : 'Architects are unavailable');
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!selectedBureauIds.length) {
      setBureauFilterHits([]);
      setBureauFilterLoading(false);
      setBureauFilterError(null);
      return;
    }

    const controller = new AbortController();
    setBureauFilterLoading(true);
    setBureauFilterError(null);
    loadAggregatePlaces({
      architectIds: selectedBureauIds,
      bbox: resultBounds
        ? [resultBounds.west, resultBounds.south, resultBounds.east, resultBounds.north]
        : null,
      signal: controller.signal
    })
      .then(({ hits }) => {
        if (controller.signal.aborted) return;
        setBureauFilterHits(hits);
        setBureauFilterLoading(false);
        setResultsVersion((value) => value + 1);
      })
      .catch((reason: unknown) => {
        if (controller.signal.aborted) return;
        setBureauFilterHits([]);
        setBureauFilterLoading(false);
        setBureauFilterError(reason instanceof Error ? reason.message : 'Architect projects are unavailable');
      });
    return () => controller.abort();
  }, [resultBounds, selectedBureauIds]);

  const addBureauFilter = useCallback((bureau: ArchitectSummary) => {
    setSelectedBureaus((current) =>
      current.some((item) => item.id === bureau.id)
        ? current
        : [...current, bureau].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
          )
    );
    setSelectedPlaceId(null);
    setSequence(null);
  }, []);

  const toggleBureauFilter = useCallback((bureau: ArchitectSummary) => {
    setSelectedBureaus((current) =>
      current.some((item) => item.id === bureau.id)
        ? current.filter((item) => item.id !== bureau.id)
        : [...current, bureau].sort((a, b) =>
            a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
          )
    );
    setSelectedPlaceId(null);
    setSequence(null);
  }, []);

  const clearBureauFilters = useCallback(() => {
    setSelectedBureaus([]);
    setSelectedPlaceId(null);
    setSequence(null);
  }, []);

  const selectAllFeaturedBureaus = useCallback(() => {
    setSelectedBureaus((current) => {
      const byId = new Map(current.map((bureau) => [bureau.id, bureau]));
      for (const bureau of featuredBureaus) byId.set(bureau.id, bureau);
      return [...byId.values()].sort((a, b) =>
        a.name.localeCompare(b.name, undefined, { sensitivity: 'base' })
      );
    });
    setSelectedPlaceId(null);
    setSequence(null);
  }, [featuredBureaus]);

  const addArchitectCreditFilter = useCallback(
    async (credit: { id?: string; name: string }) => {
      const known = [...selectedBureaus, ...featuredBureaus].find(
        (bureau) =>
          (credit.id && bureau.id === credit.id) ||
          foldArchitectName(bureau.name) === foldArchitectName(credit.name)
      );
      if (known) {
        addBureauFilter(known);
        return;
      }
      if (credit.id) {
        addBureauFilter({ id: credit.id, name: credit.name, projectCount: 0 });
        return;
      }
      try {
        const matches = await loadArchitects(credit.name);
        const match =
          matches.find(
            (bureau) => foldArchitectName(bureau.name) === foldArchitectName(credit.name)
          ) ?? matches[0];
        if (match) addBureauFilter(match);
      } catch {
        // Keep the place card usable when bureau lookup is temporarily unavailable.
      }
    },
    [addBureauFilter, featuredBureaus, selectedBureaus]
  );

  // Reload catalog (and selected bureau) when Architects was open from the URL.
  useEffect(() => {
    if (!architectsRouteRef.current.open) return;
    const restoreId = architectsRouteRef.current.architectId;
    const request = ++architectCatalogRequestRef.current;
    setArchitectCatalogLoading(true);
    if (isMobileSheetRef.current) changeSheetLevel('full');
    loadArchitects()
      .then(async (architects) => {
        if (request !== architectCatalogRequestRef.current) return;
        setArchitectCatalog(
          architects.map((item) => ({
            id: item.id,
            name: item.name,
            projectCount: item.projectCount,
            cover: item.cover,
            projects: []
          }))
        );
        setArchitectCatalogLoading(false);
        if (!restoreId) return;
        const detailRequest = ++architectDetailRequestRef.current;
        setArchitectProjectsLoading(true);
        try {
          const detail = await loadArchitect(restoreId);
          if (
            request !== architectCatalogRequestRef.current ||
            detailRequest !== architectDetailRequestRef.current
          ) {
            return;
          }
          setArchitectCatalog((current) => {
            const entry = {
              id: detail.architect.id,
              name: detail.architect.name,
              projectCount: detail.architect.projectCount,
              cover: detail.architect.cover,
              projects: detail.projects
            };
            if (current.some((item) => item.id === entry.id)) {
              return current.map((item) => (item.id === entry.id ? { ...item, ...entry } : item));
            }
            return [...current, entry];
          });
          setSelectedArchitectId(detail.architect.id);
        } catch {
          if (detailRequest === architectDetailRequestRef.current) {
            setSelectedArchitectId(null);
          }
        } finally {
          if (detailRequest === architectDetailRequestRef.current) {
            setArchitectProjectsLoading(false);
          }
        }
      })
      .catch(() => {
        if (request !== architectCatalogRequestRef.current) return;
        setArchitectCatalog([]);
        setArchitectCatalogLoading(false);
        setArchitectProjectsLoading(false);
      });
    // Intentionally once on mount for session restore.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const previewClearTimerRef = useRef<number | null>(null);
  const previewOpenTimerRef = useRef<number | null>(null);
  const previewPendingIdRef = useRef<string | null>(null);
  const previewActiveIdRef = useRef<string | null>(null);
  useEffect(() => {
    previewActiveIdRef.current = previewPlaceId;
  }, [previewPlaceId]);
  const previewOnHover = useCallback((placeId: string, hovered: boolean, immediate = false) => {
    if (hovered && !window.matchMedia(HOVER_PREVIEW_QUERY).matches) return;

    const cancelOpen = () => {
      if (previewOpenTimerRef.current !== null) {
        window.clearTimeout(previewOpenTimerRef.current);
        previewOpenTimerRef.current = null;
      }
      previewPendingIdRef.current = null;
    };
    const cancelClear = () => {
      if (previewClearTimerRef.current !== null) {
        window.clearTimeout(previewClearTimerRef.current);
        previewClearTimerRef.current = null;
      }
    };

    if (hovered) {
      cancelClear();
      // Already open or waiting on this pin — don't restart the settle timer.
      if (previewActiveIdRef.current === placeId || previewPendingIdRef.current === placeId) return;
      cancelOpen();
      // Geometry layers already waited HOVER_PREVIEW_OPEN_MS before calling.
      if (immediate) {
        setPreviewPlaceId(placeId);
        setHighlightedPlaceId(placeId);
        return;
      }
      previewPendingIdRef.current = placeId;
      previewOpenTimerRef.current = window.setTimeout(() => {
        previewOpenTimerRef.current = null;
        previewPendingIdRef.current = null;
        setPreviewPlaceId(placeId);
        setHighlightedPlaceId(placeId);
      }, HOVER_PREVIEW_OPEN_MS);
      return;
    }

    // Leaving this pin: drop a pending open for it, keep a short close delay for the card bridge.
    if (!placeId || previewPendingIdRef.current === placeId) cancelOpen();
    if (!placeId) {
      setPreviewPlaceId(null);
      setHighlightedPlaceId(null);
      return;
    }
    if (previewClearTimerRef.current !== null) return;
    previewClearTimerRef.current = window.setTimeout(() => {
      previewClearTimerRef.current = null;
      // Low-offset photo card can appear under the cursor without firing mouseenter until move.
      if (document.querySelector('.v2-hover-popup:hover, .v2-pin.is-hover-card:hover')) return;
      setPreviewPlaceId((current) => (current === placeId ? null : current));
      setHighlightedPlaceId((current) => (current === placeId ? null : current));
    }, 160);
  }, []);

  const activeCity = cityCache[activeCityId] ?? initialCity;
  const isWorldMode = activeCity.id === WORLD_CITY_ID;
  // Filter off: the dropdown count is the bureau's full total, so the list keeps every matching
  // project, including Between cities and other guides. Filter on in a city guide keeps this city's
  // projects, matching the recounted count for the map area.
  const scopedBureauHits = useMemo(() => {
    if (isWorldMode || !resultBounds) return bureauFilterHits;
    return bureauFilterHits.filter((hit) => hit.city.id === activeCity.id);
  }, [activeCity.id, bureauFilterHits, isWorldMode, resultBounds]);
  const places = useMemo(
    () => (bureauFilterActive ? scopedBureauHits.map((hit) => hit.place) : activeCity.places),
    [activeCity.places, bureauFilterActive, scopedBureauHits]
  );
  const bureauHitByPlaceId = useMemo(
    () => new Map(scopedBureauHits.map((hit) => [hit.place.id, hit])),
    [scopedBureauHits]
  );
  // Filter by map area: list follows committed viewport bounds (city + Between cities).
  const resultPlaces = useMemo(
    () => (resultBounds ? places.filter((place) => isPlaceInsideBounds(place, resultBounds)) : places),
    [places, resultBounds]
  );
  // Top-10 stays fixed. Counts follow the active category and the projects the list can show.
  // Filter by map area recounts that same scope inside the city or the visible map.
  const cityScopedFeatured = useMemo(() => {
    if (isWorldMode || !resultBounds || !featuredBureaus.length || !activeCity.places.length) return null;
    const scoped = placesInCategory(
      activeCity.places.filter((place) => isPlaceInsideBounds(place, resultBounds)),
      activeCategory
    );
    return withScopedProjectCounts(featuredBureaus, scoped);
  }, [activeCategory, activeCity.places, featuredBureaus, isWorldMode, resultBounds]);
  const categoryScopedFeatured = useMemo(() => {
    if (resultBounds || !featuredScopePlaces || !featuredBureaus.length) return null;
    return withScopedProjectCounts(featuredBureaus, placesInCategory(featuredScopePlaces, activeCategory));
  }, [activeCategory, featuredBureaus, featuredScopePlaces, resultBounds]);
  const featuredBureausForPicker =
    cityScopedFeatured ?? worldScopedFeatured ?? categoryScopedFeatured ?? featuredBureaus;
  const featuredPickerLoading =
    featuredBureausLoading ||
    (!isWorldMode && Boolean(resultBounds) && (loadingCityId !== null || activeCity.places.length === 0)) ||
    (isWorldMode && worldScopedFeaturedLoading) ||
    (!resultBounds && (featuredScopeLoading || !featuredScopePlaces));

  useEffect(() => {
    if (!isWorldMode || !featuredBureaus.length || !resultBounds) {
      setWorldScopedFeatured(null);
      setWorldScopedFeaturedLoading(false);
      return;
    }

    const controller = new AbortController();
    setWorldScopedFeaturedLoading(true);
    loadAggregatePlaces({
      architectIds: [],
      bbox: [resultBounds.west, resultBounds.south, resultBounds.east, resultBounds.north],
      signal: controller.signal
    })
      .then(({ hits }) => {
        if (controller.signal.aborted) return;
        const scoped = placesInCategory(
          hits.map((hit) => hit.place).filter((place) => isPlaceInsideBounds(place, resultBounds)),
          activeCategory
        );
        setWorldScopedFeatured(withScopedProjectCounts(featuredBureaus, scoped));
        setWorldScopedFeaturedLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setWorldScopedFeatured(null);
        setWorldScopedFeaturedLoading(false);
      });
    return () => controller.abort();
  }, [activeCategory, featuredBureaus, isWorldMode, resultBounds]);

  // Filter by map area off: load the projects behind the Top-10, then count the active category.
  useEffect(() => {
    if (resultBounds || !featuredBureaus.length) {
      setFeaturedScopePlaces(null);
      setFeaturedScopeLoading(false);
      return;
    }

    const controller = new AbortController();
    setFeaturedScopeLoading(true);
    loadAggregatePlaces({
      architectIds: featuredBureaus.map((bureau) => bureau.id),
      signal: controller.signal
    })
      .then(({ hits }) => {
        if (controller.signal.aborted) return;
        setFeaturedScopePlaces(hits.map((hit) => hit.place));
        setFeaturedScopeLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setFeaturedScopePlaces([]);
        setFeaturedScopeLoading(false);
      });
    return () => controller.abort();
  }, [featuredBureaus, resultBounds]);

  // Between cities below city zoom: walks stay in All as points. The Walk tab returns at city zoom.
  const walkFilterVisible = !isWorldMode || mapZoom >= CITY_ZOOM;
  const availableFilters = useMemo(
    () => (walkFilterVisible ? FILTERS : FILTERS.filter((filter) => filter.value !== 'walk')),
    [walkFilterVisible]
  );
  const activeCategoryLabel =
    availableFilters.find((filter) => filter.value === activeCategory)?.label ?? 'All places';

  useEffect(() => {
    if (!walkFilterVisible && activeCategory === 'walk') setActiveCategory(DEFAULT_CATEGORY);
  }, [activeCategory, walkFilterVisible]);

  const searchBlurTimerRef = useRef(0);
  useEffect(() => () => window.clearTimeout(searchBlurTimerRef.current), []);

  const focusSearch = useCallback(() => {
    searchRef.current?.focus({ preventScroll: true });
  }, [searchRef]);

  useEffect(() => {
    const openSearch = (event: KeyboardEvent) => {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== 'k') return;
      event.preventDefault();
      focusSearch();
    };
    window.addEventListener('keydown', openSearch);
    return () => window.removeEventListener('keydown', openSearch);
  }, [focusSearch]);

  useEffect(() => {
    const q = deferredQuery.trim();
    if (!q) {
      setGlobalSearch(EMPTY_GLOBAL_SEARCH);
      setGlobalSearchLoading(false);
      setGlobalSearchError(null);
      return;
    }

    const controller = new AbortController();
    setGlobalSearchLoading(true);
    setGlobalSearchError(null);
    const timer = window.setTimeout(() => {
      const bounds = mapRef.current ? getVisibleMapBounds(mapRef.current) : null;
      const bbox = bounds
        ? ([bounds.west, bounds.south, bounds.east, bounds.north] as [
            west: number,
            south: number,
            east: number,
            north: number
          ])
        : null;
      searchPlaces(q, { cityId: activeCityId, bbox, signal: controller.signal })
        .then((result) => {
          if (controller.signal.aborted) return;
          setGlobalSearch({
            status: result.status,
            hits: result.hits,
            groups: result.groups,
            architects: result.architects
          });
          setGlobalSearchLoading(false);
        })
        .catch((reason: unknown) => {
          if (controller.signal.aborted || (reason instanceof DOMException && reason.name === 'AbortError')) return;
          setGlobalSearch(EMPTY_GLOBAL_SEARCH);
          setGlobalSearchLoading(false);
          setGlobalSearchError(reason instanceof Error ? reason.message : 'Search is unavailable');
        });
    }, 120);

    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [activeCityId, deferredQuery, globalSearchRetry]);
  const recommendedGlobalHits = useMemo(
    () =>
      activeCity.places.slice(0, 6).map((place) => ({
        key: `${activeCity.id}:${place.id}`,
        city: activeCity,
        place
      })),
    [activeCity]
  );
  const browseSearchHits = useMemo(
    () => (globalSearch.hits.length ? globalSearch.hits : recommendedGlobalHits),
    [globalSearch.hits, recommendedGlobalHits]
  );
  const globalSelectedHit = useMemo(() => {
    const pool = committedSearch?.hits ?? globalSearch.hits;
    return pool.find((hit) => hit.key === globalSelectedKey) ?? null;
  }, [committedSearch, globalSearch.hits, globalSelectedKey]);
  const selectedArchitect = useMemo(
    () => architectCatalog.find((architect) => architect.id === selectedArchitectId) ?? null,
    [architectCatalog, selectedArchitectId]
  );
  const architectProjects = useMemo(() => {
    const all = selectedArchitect?.projects ?? [];
    if (!filterArchitectByArea || !architectAreaBounds) return all;
    return all.filter(
      (project) => placeHasCoordinates(project.place) && isPlaceInsideBounds(project.place, architectAreaBounds)
    );
  }, [architectAreaBounds, filterArchitectByArea, selectedArchitect]);
  const visibleArchitects = architectCatalog;
  /** City picker lives in search: empty field → top-10; typing → name/country filter (frontend). */
  // Live query (not deferred): city chips must tighten as soon as the user types.
  const searchCityHits = useMemo(() => suggestCities(cities, query), [cities, query]);
  const selectedArchitectProject = useMemo(() => {
    if (!architectProjectKey || !selectedArchitect) return null;
    return selectedArchitect.projects.find((project) => project.key === architectProjectKey) ?? null;
  }, [architectProjectKey, selectedArchitect]);
  // Left rail stays on the city catalogue unless the user opens Read about this place.
  const placeSearch = useMemo(
    () => resolvePlaceSearch(resultPlaces, '', activeCategory),
    [activeCategory, resultPlaces]
  );
  const visiblePlaces = placeSearch.places;
  const mapPhotoPlaces = useMemo(
    () =>
      resultPlaces.filter(
        (place) => architectsOpen || activeCategory === 'all' || place.category === activeCategory
      ),
    [activeCategory, architectsOpen, resultPlaces]
  );
  const guidePlace = useMemo(() => {
    if (selectedArchitectProject) return selectedArchitectProject.place;
    return places.find((place) => place.id === selectedPlaceId) ?? null;
  }, [places, selectedArchitectProject, selectedPlaceId]);
  const searchPlace = globalSelectedHit?.place ?? null;
  // Search overlay highlights via highlightedPlaceId only — promoting it to map selection
  // would start focus/orbit camera when a compact card is chosen.
  const selectedPlace = guidePlace;
  const visiblePlacesRef = useRef(visiblePlaces);
  visiblePlacesRef.current = visiblePlaces;
  const sequencePlaces = useMemo(() => {
    if (architectsOpen && selectedArchitect) {
      return architectProjects.map((hit) => hit.place);
    }
    if (!sequence) return visiblePlaces;
    const byId = new Map(places.map((place) => [place.id, place]));
    return sequence.ids.flatMap((id) => byId.get(id) ?? []);
  }, [architectProjects, architectsOpen, places, selectedArchitect, sequence, visiblePlaces]);
  const selectedListIndex = guidePlace
    ? sequencePlaces.findIndex((place) => place.id === guidePlace.id)
    : -1;
  const previousPlace = selectedListIndex > 0 ? sequencePlaces[selectedListIndex - 1]! : null;
  const nextPlace =
    selectedListIndex >= 0 && selectedListIndex < sequencePlaces.length - 1
      ? sequencePlaces[selectedListIndex + 1]!
      : null;
  const listLabel = bureauFilterActive
    ? selectedBureaus.length === 1
      ? selectedBureaus[0]!.name
      : `${selectedBureaus.length} architects`
    : isWorldMode
      ? 'Between cities'
      : activeCategoryLabel;
  const listLabelRef = useRef(listLabel);
  listLabelRef.current = listLabel;
  // Architect project pins only after a bureau is selected (list endpoint has no projects).
  // Selected bureau always shows place markers (never collapsed into city pins).
  const architectMapHits = useMemo(() => {
    if (!architectsOpen || !selectedArchitect) return [] as GlobalPlaceHit[];
    return architectProjects.filter((hit) => placeHasCoordinates(hit.place));
  }, [architectProjects, architectsOpen, selectedArchitect]);
  // City pins only on the global map. Architects over a city guide keeps All place markers;
  // a selected bureau never shows city clusters.
  const showCityPins =
    !bureauFilterActive && !selectedArchitect && isWorldMode && mapZoom < WORLD_CITY_PINS_ZOOM;
  // Architects map always treats markers as All (city guide + bureau projects across categories).
  const mapCategoryFilter: CategoryFilter = architectsOpen ? 'all' : activeCategory;
  const searchOverlayHits = useMemo(() => {
    if (!(searchPanelOpen || searchReading)) return [] as GlobalPlaceHit[];
    if (committedSearch && committedSearch.query === query.trim()) return committedSearch.hits;
    return globalSearch.hits;
  }, [committedSearch, globalSearch.hits, query, searchPanelOpen, searchReading]);

  // Search overlay can surface places outside the current guide; keep their markers on the map.
  const renderedMapPlaces = useMemo(() => {
    // Light search stubs have no coordinates until the city/world guide resolves.
    const searchPlaces = searchOverlayHits.map((hit) => hit.place).filter(placeHasCoordinates);
    // Selected bureau: only that architect's projects (no city clusters, no other guide places).
    if (architectsOpen && selectedArchitect) {
      const bureauIds = new Set(architectMapHits.map((hit) => hit.place.id));
      const merged = architectMapHits.map((hit) => hit.place);
      // Search may highlight a bureau project already on the map; never add foreign places.
      for (const place of searchPlaces) {
        if (bureauIds.has(place.id) && !merged.some((item) => item.id === place.id)) {
          merged.push(place);
        }
      }
      if (selectedPlace && bureauIds.has(selectedPlace.id) && !merged.some((place) => place.id === selectedPlace.id)) {
        merged.push(selectedPlace);
      }
      return merged;
    }
    // Architects index over a city guide → All places.
    // Architects index / Between cities on the global map → world places (+ city pins via showCityPins).
    const categoryPlaces =
      isWorldMode
        ? architectsOpen || activeCategory === 'all'
          ? places
          : places.filter((place) => place.category === activeCategory)
        : architectsOpen || activeCategory === 'all'
          ? resultPlaces
          : resultPlaces.filter((place) => place.category === activeCategory);
    const merged = [...categoryPlaces];
    for (const place of searchPlaces) {
      if (!merged.some((item) => item.id === place.id)) merged.push(place);
    }
    const inView =
      bureauFilterActive || isWorldMode || searchOverlayHits.length || !mapViewportBounds
        ? merged
        : merged.filter((place) => isPlaceInsideBounds(place, mapViewportBounds));
    return selectedPlace && !inView.some((place) => place.id === selectedPlace.id)
      ? [...inView, selectedPlace]
      : inView;
  }, [
    activeCategory,
    architectMapHits,
    architectsOpen,
    bureauFilterActive,
    isWorldMode,
    mapViewportBounds,
    places,
    resultPlaces,
    searchOverlayHits,
    selectedArchitect,
    selectedPlace
  ]);
  // Recomputed per settled viewport (mapViewportBounds changes on moveend), not per frame.
  const photoPlaceIds = useMemo(() => {
    const map = mapRef.current;
    // Selected bureau: photo pins from that architect's projects only.
    if (architectsOpen && selectedArchitect) {
      const photoPool = architectMapHits.map((hit) => hit.place);
      if (photoPool.length <= 40) return new Set(photoPool.map((place) => place.id));
      if (!map || !mapViewportBounds) {
        return new Set(photoPool.slice(0, MAX_PHOTO_PINS).map((place) => place.id));
      }
      return pickPhotoPlaceIds(map, photoPool, selectedPlaceId);
    }
    const photoPool = mapPhotoPlaces;
    const ids = !map || !mapViewportBounds
      ? new Set(photoPool.slice(0, MAX_PHOTO_PINS).map((place) => place.id))
      : pickPhotoPlaceIds(map, photoPool, selectedPlaceId);
    // Between cities / Architects overview: desktop keeps MAX_PHOTO_PINS (10); mobile stays leaner.
    if (!isWorldMode || !isMobileSheet) return ids;
    return new Set([...ids].slice(0, 4));
  }, [
    architectMapHits,
    architectsOpen,
    isMobileSheet,
    isWorldMode,
    mapPhotoPlaces,
    mapViewportBounds,
    selectedArchitect,
    selectedPlaceId
  ]);
  selectedPlaceRef.current = guidePlace;
  const previewPlace =
    previewPlaceId && previewPlaceId !== selectedPlaceId
      ? (selectedArchitect?.projects.find((project) => project.place.id === previewPlaceId)?.place ??
        places.find((place) => place.id === previewPlaceId) ??
        null)
      : null;

  /** Closes the guide card and returns to the list; map stays on the place that was open. */
  const closePlace = useCallback((history: HistoryMode, _restoreCamera = true) => {
    const returnedId = selectedPlaceRef.current?.id ?? null;
    setSelectedPlaceId(null);
    setSequence(null);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(returnedId);
    writeHistory(
      history,
      architectsHref(cityPath(activeCityId), {
        open: architectsOpenRef.current,
        architectId: selectedArchitectIdRef.current
      }),
      {}
    );
  }, [activeCityId]);
  const clearSelection = useCallback(
    (replaceHistory = false) => closePlace(replaceHistory ? 'replace' : 'push'),
    [closePlace]
  );

  /** Opens a card. The first card of a visit remembers the list order for Previous / Next. */
  const openPlace = useCallback(
    (place: CuratedPlace, history: HistoryMode, moveCamera = true) => {
      // Guide / map place cards replace any search-detail session on the left.
      setSearchReading(false);
      setGlobalSelectedKey(null);
      setGlobalHighlightedKey(null);
      setSearchPanelOpen(false);
      setDesktopGlobalSearchActive(false);
      if (!selectedPlaceRef.current) {
        setSequence({ ids: visiblePlacesRef.current.map((item) => item.id), label: listLabelRef.current });
      }
      setSelectedPlaceId(place.id);
      setPreviewPlaceId(null);
      setHighlightedPlaceId(null);
      if (isMobileSheetRef.current) changeSheetLevel('half');
      lastSelectedIdRef.current = place.id;
      writeHistory(
        history,
        architectsHref(placePath(activeCityId, place.id), {
          open: architectsOpenRef.current,
          architectId: selectedArchitectIdRef.current
        }),
        { placeId: place.id }
      );
      if (moveCamera && mapRef.current) focusPlaceCamera(mapRef.current, place, buildings3dRef.current);
    },
    [activeCityId, changeSheetLevel, isMobileSheetRef]
  );
  const selectPlace = useCallback(
    (place: CuratedPlace, moveCamera = true, replaceHistory = false) =>
      openPlace(place, replaceHistory ? 'replace' : 'push', moveCamera),
    [openPlace]
  );
  const restoreSearchCamera = useCallback((keepSearchPadding = false) => {
    const map = mapRef.current;
    const snapshot = searchReturnCameraRef.current;
    searchReturnCameraRef.current = null;
    if (!keepSearchPadding) setDesktopGlobalSearchActive(false);
    if (!map || !snapshot) return;
    map.easeTo({ ...snapshot, padding: getMapPadding(), duration: 420 });
  }, []);
  const openSearchHit = useCallback(
    (hit: GlobalPlaceHit, hitsToCommit?: GlobalPlaceHit[]) => {
      // Place detail always opens on the left; the right panel stays a results list only.
      if (selectedPlaceRef.current) closePlace('replace');
      const pool = hitsToCommit ?? committedSearch?.hits ?? browseSearchHits;
      const committedHits = pool.length ? pool : [hit];
      setCommittedSearch({ query: query.trim(), hits: committedHits });
      setGlobalSelectedKey(hit.key);
      setGlobalHighlightedKey(hit.key);
      setSearchReading(true);
      setSearchPanelOpen(false);
      setPreviewPlaceId(null);
      setHighlightedPlaceId(hit.place.id);
      setSelectedPlaceId(null);
      setSequence(null);
      setArchitectProjectKey(null);
      searchRef.current?.blur();
      if (isMobileSheetRef.current) changeSheetLevel('half');
      const map = mapRef.current;
      searchExploredCityRef.current = false;
      if (map && !searchReturnCameraRef.current) searchReturnCameraRef.current = readCamera(map);
      setDesktopGlobalSearchActive(false);

      const hadCoordinates = placeHasCoordinates(hit.place);
      // Other city / Between cities: snap — no long fly across the map.
      const animateCamera = hit.city.id === activeCityIdRef.current;
      if (hadCoordinates && map) {
        focusPlaceCamera(map, hit.place, buildings3dRef.current, { animate: animateCamera });
      }

      // Search rows are light stubs — hydrate the left detail from the place endpoint.
      const requestKey = hit.key;
      const guideId = hit.city.id;
      loadPlace(guideId, hit.place.id)
        .then(({ city, place }) => {
          const resolved: GlobalPlaceHit = {
            key: hit.key,
            city: { ...city, places: [place] },
            place,
            locationLabel: hit.locationLabel
          };
          const patchHits = (hits: GlobalPlaceHit[]) =>
            hits.map((entry) => (entry.key === hit.key ? resolved : entry));
          setCommittedSearch((current) =>
            current ? { ...current, hits: patchHits(current.hits) } : { query: query.trim(), hits: [resolved] }
          );
          setGlobalSearch((current) =>
            current.hits.some((entry) => entry.key === hit.key)
              ? {
                  ...current,
                  hits: patchHits(current.hits),
                  groups: current.groups.map((group) => ({ ...group, hits: patchHits(group.hits) }))
                }
              : current
          );
          setCityCache((current) => {
            const existing = current[guideId];
            if (!existing) return current;
            const places = existing.places.some((item) => item.id === place.id)
              ? existing.places.map((item) => (item.id === place.id ? place : item))
              : [...existing.places, place];
            return { ...current, [guideId]: { ...existing, places } };
          });
          if (globalSelectedKeyRef.current !== requestKey) return;
          // Same-city hits keep map selection so the 360° orbit still runs.
          if (guideId === activeCityIdRef.current) setSelectedPlaceId(place.id);
          setHighlightedPlaceId(place.id);
          const liveMap = mapRef.current;
          if (liveMap && placeHasCoordinates(place) && !hadCoordinates) {
            focusPlaceCamera(liveMap, place, buildings3dRef.current, { animate: animateCamera });
          }
        })
        .catch(() => {
          /* Keep the left card on light search fields; map stays put. */
        });
    },
    [browseSearchHits, changeSheetLevel, closePlace, committedSearch, isMobileSheetRef, query]
  );
  /** Left search detail → results list on the right. */
  const backToSearchResults = useCallback(() => {
    setSearchReading(false);
    setGlobalSelectedKey(null);
    setSelectedPlaceId(null);
    setSequence(null);
    setSearchPanelOpen(true);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(null);
    setDesktopGlobalSearchActive(true);
    if (searchExploredCityRef.current) {
      // City guide already reframed the map — keep that view.
      searchExploredCityRef.current = false;
      searchReturnCameraRef.current = null;
      return;
    }
    restoreSearchCamera(true);
  }, [restoreSearchCamera]);

  /** Architects map pin → left place detail (same as city guide). */
  const openArchitectMapPlace = useCallback(
    (place: CuratedPlace) => {
      setSearchReading(false);
      setSearchPanelOpen(false);
      setGlobalSelectedKey(null);
      setGlobalHighlightedKey(null);
      setDesktopGlobalSearchActive(false);
      selectPlace(place);
    },
    [selectPlace]
  );
  /** Left search detail → results list. */
  const backToSearchPlace = backToSearchResults;
  const collapseSearchToGuide = useCallback(() => {
    const trimmed = query.trim();
    if (trimmed && browseSearchHits.length) {
      setCommittedSearch((current) =>
        current && current.query === trimmed ? current : { query: trimmed, hits: browseSearchHits }
      );
    }
    setSearchPanelOpen(false);
    setSearchReading(false);
    setGlobalSelectedKey(null);
    setGlobalHighlightedKey(null);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(null);
    searchRef.current?.blur();
    restoreSearchCamera(false);
  }, [browseSearchHits, query, restoreSearchCamera]);
  const clearGlobalSearch = useCallback(() => {
    setQuery('');
    setSearchPanelOpen(false);
    setSearchReading(false);
    setCommittedSearch(null);
    setGlobalSelectedKey(null);
    setGlobalHighlightedKey(null);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(null);
    restoreSearchCamera(false);
  }, [restoreSearchCamera]);
  const openArchitects = useCallback(() => {
    // Keep any open place-search session; Architects is an explore mode, not a search dismiss.
    architectsEnteredFromGuideRef.current = false;
    setSelectedPlaceId(null);
    setArchitectQuery('');
    setSelectedArchitectId(null);
    setArchitectProjectKey(null);
    setArchitectHighlightedKey(null);
    setFilterArchitectByArea(false);
    setArchitectAreaBounds(null);
    setArchitectProjectsLoading(false);
    setArchitectsOpen(true);
    writeHistory('replace', architectsHref(cityPath(activeCityIdRef.current), { open: true, architectId: null }), {});
    if (isMobileSheetRef.current) changeSheetLevel('full');

    const request = ++architectCatalogRequestRef.current;
    setArchitectCatalogLoading(true);
    loadArchitects()
      .then((architects) => {
        if (request !== architectCatalogRequestRef.current) return;
        setArchitectCatalog(
          architects.map((item) => ({
            id: item.id,
            name: item.name,
            projectCount: item.projectCount,
            cover: item.cover,
            projects: []
          }))
        );
        setArchitectCatalogLoading(false);
      })
      .catch(() => {
        if (request !== architectCatalogRequestRef.current) return;
        setArchitectCatalog([]);
        setArchitectCatalogLoading(false);
      });
  }, [changeSheetLevel, isMobileSheetRef]);

  const selectArchitectCollection = useCallback((architect: ArchitectCollection) => {
    setArchitectCatalog((current) =>
      current.some((entry) => entry.id === architect.id) ? current : [...current, architect]
    );
    setSelectedArchitectId(architect.id);
    setArchitectProjectKey(null);
    setSelectedPlaceId(null);
    setHighlightedPlaceId(null);
    setArchitectHighlightedKey(null);
    setFilterArchitectByArea(false);
    setArchitectAreaBounds(null);

    if (architect.projects.length) return;

    const request = ++architectDetailRequestRef.current;
    setArchitectProjectsLoading(true);
    loadArchitect(architect.id)
      .then((detail) => {
        if (request !== architectDetailRequestRef.current) return;
        setArchitectCatalog((current) =>
          current.map((entry) =>
            entry.id === architect.id
              ? {
                  ...entry,
                  name: detail.architect.name,
                  projectCount: detail.architect.projectCount,
                  projects: detail.projects
                }
              : entry
          )
        );
        setArchitectProjectsLoading(false);
      })
      .catch(() => {
        if (request !== architectDetailRequestRef.current) return;
        setArchitectProjectsLoading(false);
      });
  }, []);

  /** Enter Architects mode from a place credit (keeps Back → previous guide). */
  const enterArchitectsFromPlace = useCallback(() => {
    architectsEnteredFromGuideRef.current = !architectsOpenRef.current;
    setSelectedPlaceId(null);
    setSequence(null);
    setArchitectProjectKey(null);
    setArchitectHighlightedKey(null);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(null);
    setArchitectQuery('');
    setFilterArchitectByArea(false);
    setArchitectAreaBounds(null);
    setSearchPanelOpen(false);
    setSearchReading(false);
    setGlobalSelectedKey(null);
    setGlobalHighlightedKey(null);
    setDesktopGlobalSearchActive(false);
    searchRef.current?.blur();
    setArchitectsOpen(true);
    writeHistory(
      'replace',
      architectsHref(cityPath(activeCityIdRef.current), { open: true, architectId: null }),
      {}
    );
    if (isMobileSheetRef.current) changeSheetLevel('full');
  }, [changeSheetLevel, isMobileSheetRef]);

  /** Place credit with catalog id → Architects mode (no name matching). */
  const openArchitectById = useCallback(
    (id: string, name?: string) => {
      const architectId = id.trim();
      if (!architectId) return;
      enterArchitectsFromPlace();
      const cached = architectCatalog.find((entry) => entry.id === architectId);
      if (cached) {
        selectArchitectCollection(cached);
        return;
      }
      selectArchitectCollection({
        id: architectId,
        name: name?.trim() || architectId,
        projectCount: 0,
        projects: []
      });
    },
    [architectCatalog, enterArchitectsFromPlace, selectArchitectCollection]
  );

  /** Legacy byline string → Architects mode (match catalog by name). */
  const openArchitectByName = useCallback(
    (rawName: string) => {
      const name = rawName.trim();
      if (!name) return;
      enterArchitectsFromPlace();

      const toCollection = (item: {
        id: string;
        name: string;
        projectCount: number;
        cover?: ArchitectCollection['cover'];
      }): ArchitectCollection => ({
        id: item.id,
        name: item.name,
        projectCount: item.projectCount,
        cover: item.cover,
        projects: []
      });

      const cached = matchArchitectCollection(architectCatalog, name);
      if (cached) {
        selectArchitectCollection(cached);
        return;
      }

      const request = ++architectCatalogRequestRef.current;
      setArchitectCatalogLoading(true);
      Promise.all([loadArchitects().catch(() => []), loadArchitects(name).catch(() => [])]).then(
        ([all, searched]) => {
          if (request !== architectCatalogRequestRef.current) return;
          const full = all.map(toCollection);
          const hits = searched.map(toCollection);
          const byId = new Map(full.map((entry) => [entry.id, entry]));
          for (const hit of hits) {
            if (!byId.has(hit.id)) byId.set(hit.id, hit);
          }
          const merged = [...byId.values()];
          setArchitectCatalog(merged);
          setArchitectCatalogLoading(false);

          const match =
            matchArchitectCollection(merged, name) ??
            matchArchitectCollection(hits, name) ??
            (hits.length === 1 ? hits[0]! : null);
          if (match) selectArchitectCollection(match);
        }
      );
    },
    [architectCatalog, enterArchitectsFromPlace, selectArchitectCollection]
  );

  const openArchitectCredit = useCallback(
    (credit: { id?: string; name: string }) => {
      if (credit.id) openArchitectById(credit.id, credit.name);
      else openArchitectByName(credit.name);
    },
    [openArchitectById, openArchitectByName]
  );
  const closeArchitects = useCallback(() => {
    architectsEnteredFromGuideRef.current = false;
    architectProjectKeyRef.current = null;
    setArchitectsOpen(false);
    setSelectedArchitectId(null);
    setArchitectProjectKey(null);
    setArchitectHighlightedKey(null);
    setFilterArchitectByArea(false);
    setArchitectAreaBounds(null);
    setSelectedPlaceId(null);
    setHighlightedPlaceId(null);
    writeHistory(
      'replace',
      architectsHref(cityPath(activeCityIdRef.current), { open: false, architectId: null }),
      {}
    );
  }, []);
  /**
   * Architects: open project card, fly to it, and adopt that place's city / Between cities
   * as the map guide so markers match the left-panel context.
   */
  const openArchitectProject = useCallback(
    (hit: GlobalPlaceHit, replaceHistory = false, mobileSheetLevel: SheetLevel = 'half') => {
      const requestKey = hit.key;
      const guideId = hit.city.id;
      architectProjectKeyRef.current = requestKey;

      const applySelection = (resolved: GlobalPlaceHit) => {
        if (architectProjectKeyRef.current !== requestKey) return;
        setSelectedPlaceId(resolved.place.id);
        setArchitectProjectKey(resolved.key);
        setArchitectHighlightedKey(null);
        setPreviewPlaceId(null);
        setHighlightedPlaceId(null);
        writeHistory(
          replaceHistory ? 'replace' : 'push',
          architectsHref(cityPath(guideId), {
            open: true,
            architectId: selectedArchitectIdRef.current
          }),
          { architectProjectKey: resolved.key }
        );
        if (isMobileSheetRef.current) changeSheetLevel(mobileSheetLevel);
        const map = mapRef.current;
        if (!map || !placeHasCoordinates(resolved.place)) return;
        skipArchitectBoundsSyncRef.current = true;
        // Architect project cards: snap to the place — no fly.
        focusPlaceCamera(map, resolved.place, buildings3dRef.current, { animate: false });
        skipArchitectBoundsSyncRef.current = false;
      };

      const patchCatalogPlace = (place: CuratedPlace, city: CuratedCity) => {
        const resolved: GlobalPlaceHit = {
          key: hit.key,
          city,
          place,
          locationLabel: hit.locationLabel
        };
        setArchitectCatalog((current) =>
          current.map((entry) => ({
            ...entry,
            projects: entry.projects.map((project) => (project.key === hit.key ? resolved : project))
          }))
        );
        return resolved;
      };

      const adoptGuide = (guide: CuratedCity) => {
        if (architectProjectKeyRef.current !== requestKey) return;
        setCityCache((current) => ({ ...current, [guide.id]: guide }));
        setLoadingCityId(null);
        // Map context follows the project — city All markers, or Between cities project pins.
        if (activeCityIdRef.current !== guide.id) {
          setActiveCityId(guide.id);
          localStorage.setItem(CITY_STORAGE_KEY, guide.id);
          setResultBounds(null);
          setActiveCategory(DEFAULT_CATEGORY);
        }
        const place = guide.places.find((candidate) => candidate.id === hit.place.id) ?? hit.place;
        applySelection(patchCatalogPlace(place, guide));
      };

      // Open the card immediately so the panel doesn't wait on the guide fetch.
      applySelection(hit);

      const cached = cityCacheRef.current[guideId];
      if (isCityGuideComplete(cached, guideId, cities)) {
        adoptGuide(cached);
        // Still refresh the place body if the stub card was light.
        const cachedPlace = cached.places.find((candidate) => candidate.id === hit.place.id);
        if (cachedPlace?.why) return;
        loadPlace(guideId, hit.place.id)
          .then(({ place }) => {
            if (architectProjectKeyRef.current !== requestKey) return;
            const existing = cityCacheRef.current[guideId];
            if (!existing || !isCityGuideComplete(existing, guideId, cities)) return;
            const places = existing.places.some((item) => item.id === place.id)
              ? existing.places.map((item) => (item.id === place.id ? place : item))
              : [...existing.places, place];
            const next = { ...existing, places };
            setCityCache((current) => ({ ...current, [guideId]: next }));
            applySelection(patchCatalogPlace(place, next));
          })
          .catch(() => undefined);
        return;
      }

      // Switch map to the project's guide and load its full marker set.
      if (activeCityIdRef.current !== guideId) {
        setActiveCityId(guideId);
        localStorage.setItem(CITY_STORAGE_KEY, guideId);
        setResultBounds(null);
        setActiveCategory(DEFAULT_CATEGORY);
        // Seed cache so activeCity resolves to this guide while the full list loads.
        setCityCache((current) => {
          if (current[guideId]) return current;
          return {
            ...current,
            [guideId]: {
              ...hit.city,
              places: placeHasCoordinates(hit.place) ? [hit.place] : []
            }
          };
        });
      }
      setLoadingCityId(guideId);
      const requestGuide = guideId === WORLD_CITY_ID ? loadWorld() : loadCity(guideId);
      requestGuide
        .then((guide) => {
          if (architectProjectKeyRef.current !== requestKey) return;
          adoptGuide(guide);
        })
        .catch(() => {
          if (architectProjectKeyRef.current !== requestKey) return;
          setLoadingCityId(null);
        });
    },
    [changeSheetLevel, cities, isMobileSheetRef]
  );
  /** Close place card → bureau projects; leave the map where it is (no reverse fly). */
  const closeArchitectProject = useCallback(() => {
    architectProjectKeyRef.current = null;
    const map = mapRef.current;
    if (map) {
      map.stop();
      skipArchitectBoundsSyncRef.current = false;
    }
    setArchitectProjectKey(null);
    setSelectedPlaceId(null);
    setGlobalSelectedKey(null);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(null);
    writeHistory(
      'replace',
      architectsHref(cityPath(activeCityIdRef.current), {
        open: true,
        architectId: selectedArchitectIdRef.current
      }),
      {}
    );
  }, []);
  const routeHandlersRef = useRef({ openPlace, closePlace, closeArchitectProject });
  routeHandlersRef.current = { openPlace, closePlace, closeArchitectProject };

  const toggleBuildings3d = useCallback(() => {
    setBuildings3d((current) => {
      const next = !current;
      localStorage.setItem(BUILDINGS_3D_STORAGE_KEY, next ? 'on' : 'off');
      return next;
    });
  }, []);

  // Entering the phone layout drops 3D until the button turns it on. Desktop restores the saved choice.
  const wasMobileSheetRef = useRef(isMobileSheet);
  useEffect(() => {
    const wasMobile = wasMobileSheetRef.current;
    wasMobileSheetRef.current = isMobileSheet;
    if (wasMobile === isMobileSheet) return;
    if (isMobileSheet) {
      setBuildings3d(false);
      return;
    }
    const stored = localStorage.getItem(BUILDINGS_3D_STORAGE_KEY);
    setBuildings3d(stored !== 'off');
  }, [isMobileSheet]);

  /** Shows a city once its places are available; only the latest request wins. */
  const showCity = useCallback(
    (
      cityId: string,
      placeId: string | null,
      cameraDuration: number,
      preserveSearch = false,
      category?: CategoryFilter,
      /** Open the guide list on this place's category and scroll to its card (no detail). */
      listFocusPlaceId?: string | null
    ) => {
      const request = ++cityRequestRef.current;
      const apply = (city: CuratedCity) => {
        if (request !== cityRequestRef.current) return;
        const detailPlace = placeId ? (city.places.find((candidate) => candidate.id === placeId) ?? null) : null;
        const listFocusPlace = listFocusPlaceId
          ? (city.places.find((candidate) => candidate.id === listFocusPlaceId) ?? null)
          : null;
        const place = detailPlace ?? listFocusPlace;
        setLoadingCityId(null);
        setCityLoadError(null);
        const nextIsWorld = city.id === WORLD_CITY_ID;
        // Filter by map area stays as the user left it; the list follows the new viewport after the camera settles.
        setSequence(null);
        setHighlightedPlaceId(listFocusPlace?.id ?? null);
        setScrollToPlaceId(listFocusPlace?.id ?? null);
        // Commit guide + selection before the camera move. Deferred transition left selectedPlaceId
        // (and 360° orbit) alive long enough to keep the map on the old place while the list updated.
        flushSync(() => {
          setActiveCityId(city.id);
          setSelectedPlaceId(detailPlace?.id ?? null);
          // A shared card link opens in its own category so Previous / Next stay in that list.
          // Otherwise the guide starts on Modern architecture.
          const linkedCategory = listFocusPlace?.category ?? detailPlace?.category ?? category ?? DEFAULT_CATEGORY;
          const guideZoom = mapRef.current?.getZoom() ?? mapZoom;
          setActiveCategory(
            nextIsWorld && linkedCategory === 'walk' && guideZoom < CITY_ZOOM
              ? DEFAULT_CATEGORY
              : linkedCategory
          );
          if (!preserveSearch) {
            // Close search chrome without wiping the input — X / clearGlobalSearch clears the query.
            setSearchPanelOpen(false);
            setSearchReading(false);
            setGlobalSelectedKey(null);
            setGlobalHighlightedKey(null);
          }
        });
        const map = mapRef.current;
        if (!map || cameraDuration <= 0) return;
        map.stop();
        if (place) focusPlaceCamera(map, place, buildings3dRef.current);
        else if (nextIsWorld) focusWorldCamera(map, cameraDuration);
        else focusCityCamera(map, city.center, cameraDuration);
      };

      const cached = cityCacheRef.current[cityId];
      const cacheReady =
        isCityGuideComplete(cached, cityId, cities) &&
        (!listFocusPlaceId || cached.places.some((candidate) => candidate.id === listFocusPlaceId));
      if (cacheReady && cached) {
        apply(cached);
        return;
      }
      setLoadingCityId(cityId);
      const requestGuide = cityId === WORLD_CITY_ID ? loadWorld() : loadCity(cityId);
      requestGuide
        .then((city) => {
          setCityCache((current) => ({ ...current, [city.id]: city }));
          apply(city);
        })
        .catch((reason: unknown) => {
          if (request !== cityRequestRef.current) return;
          setLoadingCityId(null);
          setCityLoadError(describeLoadError(reason));
          window.history.replaceState(
            {},
            '',
            architectsHref(cityPath(activeCityIdRef.current), {
              open: architectsOpenRef.current,
              architectId: selectedArchitectIdRef.current
            })
          );
        });
    },
    [cities]
  );

  const selectCity = useCallback(
    (cityId: string, replaceHistory = false) => {
      // Architects as a top-level mode is retired; bureau filter comes later.
      if (cityId === ARCHITECTS_MODE_ID) return;
      if (architectsOpenRef.current) closeArchitects();
      if (globalSearchActiveRef.current) {
        searchReturnCameraRef.current = null;
        setSearchPanelOpen(false);
        setSearchReading(false);
        setGlobalSelectedKey(null);
        setGlobalHighlightedKey(null);
        setHighlightedPlaceId(null);
        setPreviewPlaceId(null);
        setDesktopGlobalSearchActive(false);
        searchRef.current?.blur();
      }
      const nextCityId = cityIds.includes(cityId) ? cityId : fallbackCityId;
      localStorage.setItem(CITY_STORAGE_KEY, nextCityId);
      const method = replaceHistory ? 'replaceState' : 'pushState';
      const href = cityPath(nextCityId);
      if (`${window.location.pathname}${window.location.search}` !== href) {
        window.history[method]({}, '', href);
      }
      // Keep the search query in the input across city switches.
      showCity(nextCityId, null, 650, true);
    },
    [cityIds, closeArchitects, fallbackCityId, showCity]
  );

  /** Search hit waiting for its bureau's projects so the project card opens inside Architects. */
  const pendingArchitectSearchHitRef = useRef<GlobalPlaceHit | null>(null);

  const pickArchitectFromSearch = useCallback(
    (architect: ArchitectCollection, mobileSheetLevel: SheetLevel = 'full') => {
      setSearchPanelOpen(false);
      setSearchReading(false);
      setGlobalSelectedKey(null);
      setGlobalHighlightedKey(null);
      setPreviewPlaceId(null);
      setHighlightedPlaceId(null);
      setDesktopGlobalSearchActive(false);
      searchReturnCameraRef.current = null;
      searchRef.current?.blur();
      if (isMobileSheetRef.current) changeSheetLevel(mobileSheetLevel);
      selectArchitectCollection(architect);
    },
    [changeSheetLevel, isMobileSheetRef, selectArchitectCollection]
  );

  /** Architects mode: a credited place opens its bureau + project card; others open left place detail. */
  const openSearchHitInArchitects = useCallback(
    (hit: GlobalPlaceHit) => {
      const byId = hit.place.architects?.[0];
      if (byId?.id) {
        const cached = architectCatalog.find((entry) => entry.id === byId.id);
        pendingArchitectSearchHitRef.current = hit;
        pickArchitectFromSearch(
          cached ?? {
            id: byId.id,
            name: byId.name,
            projectCount: 0,
            projects: []
          },
          'half'
        );
        return;
      }
      const credit = hit.place.architect?.trim();
      const architect = credit ? matchArchitectCollection(architectCatalog, credit) : null;
      if (!architect) {
        openSearchHit(hit, browseSearchHits);
        return;
      }
      pendingArchitectSearchHitRef.current = hit;
      pickArchitectFromSearch(architect, 'half');
    },
    [architectCatalog, browseSearchHits, openSearchHit, pickArchitectFromSearch]
  );

  useEffect(() => {
    const pending = pendingArchitectSearchHitRef.current;
    if (!pending || !selectedArchitect || architectProjectsLoading) return;
    pendingArchitectSearchHitRef.current = null;
    const title = foldArchitectName(pending.place.title);
    const project =
      selectedArchitect.projects.find((candidate) => candidate.place.id === pending.place.id) ??
      selectedArchitect.projects.find((candidate) => foldArchitectName(candidate.place.title) === title);
    if (project) openArchitectProject(project, false, 'half');
  }, [architectProjectsLoading, openArchitectProject, selectedArchitect]);

  const exploreSearchPlaceCity = useCallback(() => {
    if (!globalSelectedHit) return;
    const { city, place } = globalSelectedHit;
    if (architectsOpenRef.current) closeArchitects();
    searchExploredCityRef.current = true;
    searchReturnCameraRef.current = null;
    setSearchPanelOpen(true);
    setSearchReading(false);
    setDesktopGlobalSearchActive(true);
    searchRef.current?.blur();
    localStorage.setItem(CITY_STORAGE_KEY, city.id);
    writeHistory('push', cityPath(city.id), {});
    // Prefer the hydrated guide (category + geometry); light hits default category until resolved.
    showCity(city.id, null, 650, true, placeHasCoordinates(place) ? place.category : undefined, place.id);
  }, [closeArchitects, globalSelectedHit, showCity]);

  /** Architects project card: leave Architects for that city's place list + default city zoom. */
  const exploreArchitectPlaceCity = useCallback(() => {
    const hit = selectedArchitectProject;
    if (!hit || hit.city.id === WORLD_CITY_ID) return;
    const { city } = hit;
    closeArchitects();
    localStorage.setItem(CITY_STORAGE_KEY, city.id);
    writeHistory('push', cityPath(city.id), {});
    showCity(city.id, null, 650, false);
    if (isMobileSheetRef.current) changeSheetLevel('half');
  }, [changeSheetLevel, closeArchitects, isMobileSheetRef, selectedArchitectProject, showCity]);

  /** Zooming out of a city guide joins Between cities without yanking the camera. */
  const enterWorldFromZoom = useCallback(() => {
    if (activeCityIdRef.current === WORLD_CITY_ID) return;
    setSelectedPlaceId(null);
    setSequence(null);
    setPreviewPlaceId(null);
    setHighlightedPlaceId(null);
    localStorage.setItem(CITY_STORAGE_KEY, WORLD_CITY_ID);
    const href = architectsHref(cityPath(WORLD_CITY_ID), {
      open: architectsOpenRef.current,
      architectId: selectedArchitectIdRef.current
    });
    if (`${window.location.pathname}${window.location.search}` !== href) {
      window.history.pushState({}, '', href);
    }
    showCity(WORLD_CITY_ID, null, 0, true);
  }, [showCity]);

  /** Zooming into a city from Between cities opens that guide without moving the camera. */
  const enterCityFromZoom = useCallback(
    (cityId: string) => {
      if (activeCityIdRef.current === cityId) return;
      setSelectedPlaceId(null);
      setSequence(null);
      setPreviewPlaceId(null);
      setHighlightedPlaceId(null);
      localStorage.setItem(CITY_STORAGE_KEY, cityId);
      const href = architectsHref(cityPath(cityId), {
        open: architectsOpenRef.current,
        architectId: selectedArchitectIdRef.current
      });
      if (`${window.location.pathname}${window.location.search}` !== href) {
        window.history.pushState({}, '', href);
      }
      showCity(cityId, null, 0, true);
    },
    [showCity]
  );

  const handleZoomSettled = useCallback(
    (zoom: number, userInitiated: boolean) => {
      if (!userInitiated) return;
      // Keep an open search card from being yanked mid-task.
      // Architects stays open; the underlying city / Between cities guide still follows zoom.
      if (globalSearchActiveRef.current && globalSelectedKey) return;
      // Don't swap the map guide while browsing a bureau's worldwide projects.
      if (architectsOpenRef.current && selectedArchitectId) return;

      if (zoom < WORLD_ENTER_ZOOM) {
        if (activeCityIdRef.current !== WORLD_CITY_ID) enterWorldFromZoom();
        return;
      }

      if (activeCityIdRef.current !== WORLD_CITY_ID) return;
      if (zoom < CITY_ENTER_FROM_WORLD_ZOOM) return;
      const map = mapRef.current;
      if (!map) return;
      const { lng, lat } = map.getCenter();
      const cityId = nearestCityId(cities, [lng, lat], CITY_ENTER_FROM_WORLD_RADIUS_KM);
      if (cityId) enterCityFromZoom(cityId);
    },
    [cities, enterCityFromZoom, enterWorldFromZoom, globalSelectedKey, selectedArchitectId]
  );

  const showSearchHitsOnMap = useCallback(() => {
    const hits = searchOverlayHits.filter((hit) => placeHasCoordinates(hit.place));
    const map = mapRef.current;
    if (!map || hits.length < 2) return;
    const lngs = hits.map((hit) => hit.place.coordinates[0]);
    const lats = hits.map((hit) => hit.place.coordinates[1]);
    map.fitBounds(
      [
        [Math.min(...lngs), Math.min(...lats)],
        [Math.max(...lngs), Math.max(...lats)]
      ],
      { padding: getMapPadding(), duration: 650, maxZoom: PLACE_ZOOM }
    );
  }, [searchOverlayHits]);

  const readLiveMapBounds = useCallback((): MapViewportBounds | null => {
    const map = mapRef.current;
    if (map) {
      const visible = getVisibleMapBounds(map);
      if (visible) return visible;
    }
    return mapViewportBounds;
  }, [mapViewportBounds]);

  const handleViewportBounds = useCallback((bounds: MapViewportBounds | null) => {
    setMapViewportBounds(bounds);
    if (!bounds || selectedPlaceRef.current) return;

    // List filter uses the visible strip, not the area hidden under the desktop panel.
    const visible = (mapRef.current && getVisibleMapBounds(mapRef.current)) || bounds;

    // While Filter by map area is on, keep list/map in sync with the viewport.
    if (resultBoundsRef.current && !architectsOpenRef.current) {
      setResultBounds(visible);
    }

    // Architects live Filter by map area; programmatic flyTo is skipped via the ref.
    if (
      !architectsOpenRef.current ||
      !filterArchitectByAreaRef.current ||
      skipArchitectBoundsSyncRef.current
    ) {
      return;
    }
    setArchitectAreaBounds(visible);
  }, []);

  /** Web Architects toggle: when on, the list tracks the live viewport. */
  const toggleArchitectFilterByArea = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setFilterArchitectByArea(false);
        setArchitectAreaBounds(null);
        return;
      }
      const bounds = readLiveMapBounds();
      if (!bounds) return;
      setMapViewportBounds(bounds);
      setArchitectAreaBounds(bounds);
      setFilterArchitectByArea(true);
    },
    [readLiveMapBounds]
  );

  const setAreaFilter = useCallback(
    (enabled: boolean) => {
      if (!enabled) {
        setResultBounds(null);
        setPreviewPlaceId(null);
        setHighlightedPlaceId(null);
        setResultsVersion((value) => value + 1);
        return;
      }
      const map = mapRef.current;
      map?.stop();
      const bounds = readLiveMapBounds();
      if (!bounds) return;
      setMapViewportBounds(bounds);
      setResultBounds(bounds);
      setPreviewPlaceId(null);
      setHighlightedPlaceId(null);
      setResultsVersion((value) => value + 1);
    },
    [readLiveMapBounds]
  );

  useEffect(() => {
    const applyArchitectsFromRoute = (architects: ArchitectsRoute) => {
      if (!architects.open) {
        if (!architectsOpenRef.current) return;
        architectsEnteredFromGuideRef.current = false;
        architectProjectKeyRef.current = null;
        setArchitectsOpen(false);
        setSelectedArchitectId(null);
        setArchitectProjectKey(null);
        setArchitectHighlightedKey(null);
        setFilterArchitectByArea(false);
        setArchitectAreaBounds(null);
        setSelectedPlaceId(null);
        setHighlightedPlaceId(null);
        return;
      }

      setArchitectsOpen(true);
      setSelectedPlaceId(null);
      if (architects.architectId === selectedArchitectIdRef.current) return;
      if (!architects.architectId) {
        setSelectedArchitectId(null);
        setArchitectProjectKey(null);
        return;
      }

      setSelectedArchitectId(architects.architectId);
      setArchitectProjectKey(null);
      const request = ++architectDetailRequestRef.current;
      setArchitectProjectsLoading(true);
      loadArchitect(architects.architectId)
        .then((detail) => {
          if (request !== architectDetailRequestRef.current) return;
          setArchitectCatalog((current) => {
            const entry = {
              id: detail.architect.id,
              name: detail.architect.name,
              projectCount: detail.architect.projectCount,
              cover: detail.architect.cover,
              projects: detail.projects
            };
            if (current.some((item) => item.id === entry.id)) {
              return current.map((item) => (item.id === entry.id ? { ...item, ...entry } : item));
            }
            return [...current, entry];
          });
          setSelectedArchitectId(detail.architect.id);
          setArchitectProjectsLoading(false);
        })
        .catch(() => {
          if (request !== architectDetailRequestRef.current) return;
          setSelectedArchitectId(null);
          setArchitectProjectsLoading(false);
        });
    };

    const applyRoute = () => {
      const route = parseRoute(cityIds, fallbackCityId);
      setAtBuildingsZoom(Boolean(route.placeId && buildings3dRef.current && !route.architects.open));
      if (route.placeId && !route.architects.open) lastSelectedIdRef.current = route.placeId;
      // Back / Forward inside the same guide only opens or closes a card; the list context stays intact.
      const guide = cityCacheRef.current[route.cityId];
      if (route.cityId === activeCityIdRef.current && guide) {
        applyArchitectsFromRoute(route.architects);
        if (route.architects.open) {
          // Architect project URLs stay on the guide city path; Back only dismisses the card.
          if (!route.placeId && selectedPlaceRef.current) {
            routeHandlersRef.current.closeArchitectProject();
          }
          return;
        }
        const place = route.placeId ? guide.places.find((candidate) => candidate.id === route.placeId) : null;
        if (place) routeHandlersRef.current.openPlace(place, 'none');
        else if (selectedPlaceRef.current) routeHandlersRef.current.closePlace('none');
        return;
      }
      showCity(route.cityId, route.architects.open ? null : route.placeId, 420);
      applyArchitectsFromRoute(route.architects);
    };

    if (window.location.pathname === '/') {
      selectCity(initialRoute.cityId, true);
    } else {
      const canonicalPath = initialRoute.placeId
        ? placePath(initialRoute.cityId, initialRoute.placeId)
        : cityPath(initialRoute.cityId);
      const canonicalHref = architectsHref(canonicalPath, initialRoute.architects);
      const current = `${window.location.pathname}${window.location.search}`;
      if (current !== canonicalHref) window.history.replaceState({}, '', canonicalHref);
    }
    window.addEventListener('popstate', applyRoute);
    return () => window.removeEventListener('popstate', applyRoute);
  }, [cityIds, fallbackCityId, initialRoute, selectCity, showCity]);

  useEffect(() => {
    const updateOnlineState = () => setIsOnline(navigator.onLine);
    updateOnlineState();
    window.addEventListener('online', updateOnlineState);
    window.addEventListener('offline', updateOnlineState);
    return () => {
      window.removeEventListener('online', updateOnlineState);
      window.removeEventListener('offline', updateOnlineState);
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    if (map.isMoving()) return;
    setPaddingKeepingView(map, getMapPadding());
  }, [mapReady, viewport]);

  // Collapsing the sheet: drop camera padding to the panel edge so the mid-screen halo
  // follows peek. Expanding peek → half must not reframe (that jump is worse than the halo).
  useEffect(() => {
    if (!isMobileSheet || !mapReady) return;
    const map = mapRef.current;
    if (!map || map.isMoving()) return;
    const next = getMapPadding();
    const currentBottom = map.getPadding().bottom ?? 0;
    if (next.bottom < currentBottom - 1) setPaddingKeepingView(map, next);

    const bounds = getVisibleMapBounds(map);
    if (!bounds) return;
    const areaFilter = Boolean(resultBoundsRef.current) && !architectsOpenRef.current;
    const architectFilter = architectsOpenRef.current && filterArchitectByAreaRef.current;
    if (!areaFilter && !architectFilter) return;
    setMapViewportBounds(bounds);
    if (areaFilter) setResultBounds(bounds);
    if (architectFilter) setArchitectAreaBounds(bounds);
  }, [isMobileSheet, mapReady, sheetLevel]);

  // Search card is an overlay — bump padding for the next fitBounds/flyTo only.
  // Do not jumpTo here: that was reframing Europe every time the panel opened.
  useEffect(() => {
    setDesktopGlobalSearchActive(globalSearchActive);
  }, [globalSearchActive]);

  // Full sheet owns the screen — drop search results instead of stacking over the catalogue.
  useEffect(() => {
    if (!isMobileSheet || sheetLevel !== 'full' || !searchPanelOpen) return;
    setSearchPanelOpen(false);
    searchRef.current?.blur();
  }, [isMobileSheet, searchPanelOpen, sheetLevel]);

  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    if (!map.isMoving()) {
      setShow3dObjects(map, buildings3d);
      return;
    }
    const applyWhenSettled = () => setShow3dObjects(map, buildings3dRef.current);
    map.once('moveend', applyWhenSettled);
    return () => {
      map.off('moveend', applyWhenSettled);
    };
  }, [buildings3d, mapReady]);

  const skipFirst3dToggleEffect = useRef(true);
  useEffect(() => {
    const map = mapRef.current;
    if (!mapReady || !map) return;
    if (skipFirst3dToggleEffect.current) {
      skipFirst3dToggleEffect.current = false;
      return;
    }
    if (!buildings3d) {
      map.stop();
      map.easeTo({ pitch: 0, bearing: 0, duration: 320 });
      return;
    }
    const phone = isMobileSheetRef.current;
    const tooFar = map.getZoom() < BUILDINGS_3D_MIN_ZOOM;
    // Desktop keeps the current framing: 3D buildings wait until the user zooms in.
    // On the phone the 3D button is the only way into 3D, so a place view that is
    // still short of the building zoom has to move closer and tilt.
    if (tooFar && !phone) return;
    map.stop();
    // Phone maxPitch is 0 while 3D is off; raise it before the tilt or the camera stays flat.
    if (phone) map.setMaxPitch(MAP_MAX_PITCH);
    map.easeTo({
      ...(phone && tooFar ? { zoom: Math.max(map.getZoom(), getPlace3dZoom()) } : {}),
      pitch: PLACE_3D_PITCH,
      bearing: Math.abs(map.getBearing()) < 1 ? PLACE_3D_BEARING : map.getBearing(),
      duration: phone && tooFar ? 780 : 520
    });
  }, [buildings3d, isMobileSheetRef, mapReady]);

  useEffect(() => {
    if (selectedPlaceId || !lastSelectedIdRef.current) return;
    const row = document.getElementById(`v2-place-${lastSelectedIdRef.current}`);
    if (row && isKeyboardNavigation() && (!document.activeElement || document.activeElement === document.body)) {
      row.querySelector<HTMLButtonElement>('.v2-place-hit')?.focus({ preventScroll: true });
    }
  }, [selectedPlaceId]);

  useEffect(() => {
    if (lightbox || aboutOpen || contactOpen) return;
    if (!selectedPlaceId && !searchPanelOpen && !searchReading) return;
    const backOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (architectsOpen && architectProjectKey) closeArchitectProject();
      else if (searchReading) backToSearchPlace();
      else if (searchPanelOpen && globalSelectedKey) backToSearchResults();
      else if (searchPanelOpen) collapseSearchToGuide();
      else clearSelection();
    };
    window.addEventListener('keydown', backOnEscape);
    return () => window.removeEventListener('keydown', backOnEscape);
  }, [
    aboutOpen,
    architectProjectKey,
    architectsOpen,
    backToSearchPlace,
    backToSearchResults,
    clearSelection,
    closeArchitectProject,
    collapseSearchToGuide,
    contactOpen,
    globalSelectedKey,
    lightbox,
    searchPanelOpen,
    searchReading,
    selectedPlaceId
  ]);

  const resetSelectionRoute = () => {
    setSelectedPlaceId(null);
    setSequence(null);
    const href = architectsHref(cityPath(activeCity.id), {
      open: architectsOpenRef.current,
      architectId: selectedArchitectIdRef.current
    });
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== href) window.history.replaceState({}, '', href);
  };

  const dismissSecondaryPanels = useCallback(() => {
    // Leave the query in the input; only close the search chrome when switching modes.
    setSearchPanelOpen(false);
    setSearchReading(false);
    setGlobalSelectedKey(null);
    setGlobalHighlightedKey(null);
    setHighlightedPlaceId(null);
    setPreviewPlaceId(null);
    searchRef.current?.blur();
    restoreSearchCamera(false);
  }, [restoreSearchCamera]);

  const changeCategory = (category: CategoryFilter) => {
    if (searchPanelOpen || searchReading) dismissSecondaryPanels();
    setActiveCategory(category);
    resetSelectionRoute();
  };

  const selectSidebarPlace = (place: CuratedPlace) => {
    if (searchReading) return;
    if (architectsOpen && selectedArchitect && architectProjectKey) {
      const hit =
        selectedArchitect.projects.find((candidate) => candidate.place.id === place.id) ??
        architectProjects.find((candidate) => candidate.place.id === place.id);
      if (hit) {
        openArchitectProject(hit, true);
        return;
      }
    }
    // City-catalogue click: leave Architects mode and open the guide card on the left.
    if (architectsOpen) closeArchitects();
    if (searchPanelOpen || searchReading) {
      searchReturnCameraRef.current = null;
      dismissSecondaryPanels();
    }
    selectPlace(place);
  };

  /** Previous / Next: snap the map to the place, no fly animation. */
  const navigateSidebarPlace = (place: CuratedPlace) => {
    if (searchReading) return;
    if (architectsOpen && selectedArchitect && architectProjectKey) {
      selectSidebarPlace(place);
      return;
    }
    if (architectsOpen) closeArchitects();
    if (searchPanelOpen || searchReading) {
      searchReturnCameraRef.current = null;
      dismissSecondaryPanels();
    }
    openPlace(place, 'push', false);
    const map = mapRef.current;
    if (map && placeHasCoordinates(place)) {
      focusPlaceCamera(map, place, buildings3dRef.current, { animate: false });
    }
  };

  const freezeList =
    previewLoading &&
    (loadingMode === 'list' || loadingMode === 'cities' || (loadingMode === 'all' && !selectedPlaceId));
  const cityPending = loadingCityId !== null || freezeList || bureauFilterLoading;
  const detailPlace =
    searchReading && globalSelectedHit
      ? globalSelectedHit.place
      : (guidePlace ?? (loadingMode === 'photos' ? (places[0] ?? null) : null));
  const searchDetailCity = searchReading && globalSelectedHit ? globalSelectedHit.city : null;
  const bureauDetailCity =
    bureauFilterActive && selectedPlaceId
      ? (bureauHitByPlaceId.get(selectedPlaceId)?.city ?? null)
      : null;

  return (
    <PreviewLoadingContext.Provider value={previewLoading}>
      <main
        ref={mainRef as Ref<HTMLElement>}
        className={`design-variant-two${globalSearchActive ? ' is-global-search' : ''}`}
        data-guide-mode={architectsOpen ? 'architects' : isWorldMode ? 'world' : 'city'}
        data-sheet={isMobileSheet ? sheetLevel : undefined}
        style={mainStyle}>
        <MapCanvas
          activeCity={activeCity}
          isWorldMode={isWorldMode}
          mapZoom={mapZoom}
          selectedPlace={selectedPlace}
          selectedPlaceId={selectedPlaceId}
          renderedMapPlaces={renderedMapPlaces}
          guideCities={cities}
          showCityPins={showCityPins}
          activeCategory={mapCategoryFilter}
          photoPlaceIds={photoPlaceIds}
          previewPlace={previewPlace}
          previewPlaceId={previewPlaceId}
          highlightedPlaceId={highlightedPlaceId}
          buildings3d={buildings3d}
          buildings3dRef={buildings3dRef}
          effectiveBuildings3d={effectiveBuildings3d}
          isCompactPins={isCompactPins}
          isMobileSheet={isMobileSheet}
          sheetLevel={sheetLevel}
          mapRef={mapRef}
          isUserZoomingRef={isUserZoomingRef}
          updateZoomModes={updateZoomModes}
          onMapReady={() => setMapReady(true)}
          onMapError={setMapError}
          onViewportBounds={handleViewportBounds}
          onSelectPlace={(place) => {
            if (architectsOpen) {
              if (selectedArchitect) {
                const hit = selectedArchitect.projects.find((project) => project.place.id === place.id);
                if (hit) {
                  openArchitectProject(hit);
                  return;
                }
                // Bureau map only has that architect's projects — ignore stray hits.
                return;
              }
              // Architects catalog: map pin → right compact card; left list stays.
              openArchitectMapPlace(place);
              return;
            }
            if (searchPlace && place.id === searchPlace.id) return;
            selectPlace(place);
          }}
          onSelectCity={(cityId) => {
            if (architectsOpen) {
              const nextCityId = cityIds.includes(cityId) ? cityId : fallbackCityId;
              localStorage.setItem(CITY_STORAGE_KEY, nextCityId);
              const href = architectsHref(cityPath(nextCityId), {
                open: true,
                architectId: selectedArchitectIdRef.current
              });
              if (`${window.location.pathname}${window.location.search}` !== href) {
                window.history.pushState({}, '', href);
              }
              showCity(nextCityId, null, 650, true);
              return;
            }
            selectCity(cityId);
          }}
          onPreviewHover={previewOnHover}
          onToggleBuildings3d={toggleBuildings3d}
          onMapClick={() => {
                // Click empty map closes the search drop; pan/drag does not (Mapbox skips click after drag).
                if (searchPanelOpen) {
                  collapseSearchToGuide();
                  return;
                }
                if (document.querySelector('.v2-architects-filter.is-open')) return;
                if (searchReading || (!selectedPlaceId && !architectProjectKey)) return;
                if (architectsOpen && architectProjectKey) closeArchitectProject();
                else closePlace('push', false);
              }}
          onDragStart={() => {
            setPreviewPlaceId(null);
          }}
          onUserMoveStart={() => {
            if (!searchPanelOpen) return;
            setSearchPanelOpen(false);
            searchRef.current?.blur();
          }}
          onZoomSettled={handleZoomSettled}
          changeSheetLevel={changeSheetLevel}
        />

        <div
          className={`v2-map-search-stack${searchPanelOpen || query || searchReading ? ' has-value' : ''}${searchPanelOpen ? ' is-open' : ''}`}>
          <div className={`v2-map-search${searchPanelOpen || query || searchReading ? ' has-value' : ''}`} role="search">
            <label htmlFor="v2-map-search-input" className="v2-visually-hidden">
              Search cities and places by name
            </label>
            <Icon name="search" />
            <input
              id="v2-map-search-input"
              ref={searchRef as Ref<HTMLInputElement>}
              type="text"
              inputMode="search"
              enterKeyHint="search"
              autoCapitalize="none"
              autoCorrect="off"
              value={query}
              onFocus={() => {
                window.clearTimeout(searchBlurTimerRef.current);
                setSearchReading(false);
                // Focus opens city recommendations even with an empty query.
                setSearchPanelOpen(true);
                if (isMobileSheet && sheetLevel !== 'peek') changeSheetLevel('peek');
              }}
              onBlur={() => {
                if (!isMobileSheet) return;
                window.clearTimeout(searchBlurTimerRef.current);
                // Wait out the tap that caused the blur so the results don't shift under the finger.
                searchBlurTimerRef.current = window.setTimeout(() => {
                  if (document.activeElement === searchRef.current) return;
                  // Scrolling the drop blurs the field on purpose — keep peek while results stay open.
                  if (document.getElementById('v2-global-search-panel')) return;
                  if (sheetLevelRef.current === 'peek') changeSheetLevel('half');
                }, 320);
              }}
              onChange={(event) => {
                const next = event.target.value;
                const trimmed = next.trim();
                setQuery(next);
                setSearchReading(false);
                // Keep the drop open while typing or empty — empty shows city suggestions.
                setSearchPanelOpen(true);
                if (isMobileSheet && sheetLevelRef.current !== 'peek') changeSheetLevel('peek');
                // Editing the query always returns to live results under the input.
                if (globalSelectedKey) {
                  setGlobalSelectedKey(null);
                  setHighlightedPlaceId(null);
                }
                if (committedSearch && trimmed !== committedSearch.query) setCommittedSearch(null);
              }}
              onKeyDown={(event) => {
                if (event.key === 'ArrowDown' && searchPanelOpen && !globalSelectedKey) {
                  event.preventDefault();
                  document.querySelector<HTMLButtonElement>('.v2-search-row button')?.focus();
                  return;
                }
                if (event.key === 'Escape') {
                  event.preventDefault();
                  event.stopPropagation();
                  if (globalSelectedKey) backToSearchResults();
                  else if (searchPanelOpen) collapseSearchToGuide();
                  else {
                    clearGlobalSearch();
                    event.currentTarget.blur();
                  }
                }
              }}
              placeholder="Search cities, places, architects"
              autoComplete="off"
              spellCheck={false}
              aria-controls={searchPanelOpen ? 'v2-global-search-panel' : undefined}
              aria-expanded={searchPanelOpen}
            />
            {searchPanelOpen || query || searchReading ? (
              <button type="button" className="v2-map-search-clear" onClick={clearGlobalSearch} aria-label="Close search">
                <Icon name="close" />
              </button>
            ) : null}
          </div>
          {searchPanelOpen ? (
            <GlobalSearchPanel
              query={query.trim()}
              loading={
                Boolean(
                  hasSearchQuery &&
                    !(committedSearch && committedSearch.query === query.trim()) &&
                    (globalSearchLoading || query !== deferredQuery)
                )
              }
              error={globalSearchError}
              result={
                committedSearch && committedSearch.query === query.trim()
                  ? {
                      status: 'results' as const,
                      hits: committedSearch.hits,
                      groups: groupHits(
                        committedSearch.hits,
                        activeCityId,
                        isWorldMode ? 'Between cities' : activeCity.name
                      ),
                      architects: globalSearch.architects
                    }
                  : globalSearch
              }
              selectedHit={null}
              highlightedKey={globalHighlightedKey}
              activeCityId={activeCityId}
              cityHits={searchCityHits}
              onSelectCity={(cityId) => {
                selectCity(cityId);
              }}
              onSelectArchitect={(architect) => {
                addBureauFilter({
                  id: architect.id,
                  name: architect.name,
                  projectCount: architect.projectCount,
                  cover: architect.cover
                });
                clearGlobalSearch();
              }}
              onSelect={(hit) =>
                architectsOpen ? openSearchHitInArchitects(hit) : openSearchHit(hit, browseSearchHits)
              }
              onBack={backToSearchResults}
              onExploreCity={exploreSearchPlaceCity}
              onOpenArchitect={addArchitectCreditFilter}
              onOpenPhoto={(index) => {
                if (!globalSelectedHit) return;
                setLightbox({ place: globalSelectedHit.place, index });
              }}
              onRetry={() => setGlobalSearchRetry((current) => current + 1)}
              onHover={(hit, hovered) => {
                setGlobalHighlightedKey((current) => (hovered ? hit.key : current === hit.key ? null : current));
                setHighlightedPlaceId((current) =>
                  hovered ? hit.place.id : current === hit.place.id ? null : current
                );
              }}
              onClose={collapseSearchToGuide}
              onShowAllOnMap={
                searchOverlayHits.filter((hit) => placeHasCoordinates(hit.place)).length > 1
                  ? showSearchHitsOnMap
                  : undefined
              }
            />
          ) : null}
        </div>

        {((!architectsOpen && !selectedPlaceId) ||
          (architectsOpen && selectedArchitect && !architectProjectKey)) &&
        !cityPending ? (
          <div className="v2-area-search" role="status">
            <button
              type="button"
              className={`v2-area-filter-toggle${
                architectsOpen ? (filterArchitectByArea ? ' is-active' : '') : resultBounds ? ' is-active' : ''
              }`}
              aria-pressed={architectsOpen ? filterArchitectByArea : Boolean(resultBounds)}
              onClick={() => {
                if (architectsOpen) toggleArchitectFilterByArea(!filterArchitectByArea);
                else setAreaFilter(!resultBounds);
              }}>
              <span aria-hidden="true">
                <i />
              </span>
              Filter by map area
            </button>
          </div>
        ) : null}

        <PlacesSidebar
          cities={cities}
          activeCity={activeCity}
          isWorldMode={isWorldMode}
          resultCount={
            bureauFilterActive ? placeSearch.matchCount : resultPlaces.length
          }
          resultsVersion={resultsVersion}
          sequenceLabel={
            architectsOpen && architectProjectKey
              ? (selectedArchitect?.name ?? selectedArchitectProject?.place.architect ?? 'Architects')
              : (sequence?.label ?? listLabel)
          }
          detailPlace={detailPlace}
          detailCity={searchDetailCity ?? bureauDetailCity ?? selectedArchitectProject?.city ?? null}
          detailBackLabel={searchReading ? 'Back to results' : undefined}
          freezeList={freezeList}
          cityPending={cityPending}
          previewLoading={previewLoading}
          loadingMode={loadingMode}
          search={placeSearch}
          availableFilters={availableFilters}
          activeCategory={activeCategory}
          featuredBureaus={featuredBureausForPicker}
          selectedBureaus={selectedBureaus}
          featuredBureausLoading={featuredPickerLoading}
          featuredBureausError={featuredBureausError}
          bureauFilterError={bureauFilterError}
          query=""
          searchResultsQuery={
            detailPlace && architectProjectKey
              ? (selectedArchitect?.name ?? selectedArchitectProject?.place.architect ?? 'Architects')
              : null
          }
          highlightedPlaceId={
            searchPlace && (searchPanelOpen || searchReading)
              ? searchPlace.id
              : (selectedPlaceId ?? highlightedPlaceId)
          }
          previewPlaceId={previewPlaceId}
          isMobileSheet={isMobileSheet}
          sheetLevel={sheetLevel}
          sheet={sheet}
          onSelectCity={selectCity}
          onSelectPlace={selectSidebarPlace}
          previousPlace={previousPlace}
          nextPlace={nextPlace}
          placePosition={selectedListIndex >= 0 ? selectedListIndex + 1 : null}
          placeCount={sequencePlaces.length}
          onNavigatePlace={navigateSidebarPlace}
          onClearSelection={() => {
            if (searchReading) backToSearchPlace();
            else if (architectProjectKey) closeArchitectProject();
            else clearSelection();
          }}
          onChangeCategory={changeCategory}
          onToggleBureau={toggleBureauFilter}
          onSelectAllBureaus={selectAllFeaturedBureaus}
          onClearBureaus={clearBureauFilters}
          searchPanelOpen={searchPanelOpen}
          onArchitectsFilterOpen={() => {
            if (searchPanelOpen) collapseSearchToGuide();
          }}
          onExitSearchResults={clearGlobalSearch}
          onOpenPhoto={(index) => {
            const place =
              (searchReading ? globalSelectedHit?.place : null) ??
              selectedArchitectProject?.place ??
              detailPlace;
            if (place) setLightbox({ place, index });
          }}
          onOpenAbout={() => setAboutOpen(true)}
          onOpenContact={() => setContactOpen(true)}
          onSetHighlightedPlaceId={setHighlightedPlaceId}
          scrollToPlaceId={scrollToPlaceId}
          onScrollToPlaceDone={() => setScrollToPlaceId(null)}
          onExploreCity={
            searchReading
              ? exploreSearchPlaceCity
              : architectProjectKey
                ? exploreArchitectPlaceCity
                : undefined
          }
          onOpenArchitect={addArchitectCreditFilter}
          architectsMode={architectsOpen}
          architects={visibleArchitects}
          architectQuery={architectQuery}
          selectedArchitect={selectedArchitect}
          architectProjects={architectProjects}
          architectCatalogLoading={architectCatalogLoading}
          architectProjectsLoading={architectProjectsLoading}
          architectProjectKey={architectProjectKey}
          architectHighlightedKey={architectHighlightedKey}
          onChangeArchitectQuery={setArchitectQuery}
          onSelectArchitect={selectArchitectCollection}
          onBackToArchitects={() => {
            mapRef.current?.stop();
            // Place → bureau (from city guide): leave Architects and restore the guide list.
            if (architectsEnteredFromGuideRef.current) {
              closeArchitects();
              return;
            }
            architectProjectKeyRef.current = null;
            setSelectedArchitectId(null);
            setArchitectProjectKey(null);
            setSelectedPlaceId(null);
            setHighlightedPlaceId(null);
            setFilterArchitectByArea(false);
            setArchitectAreaBounds(null);
          }}
          onSelectArchitectProject={(hit) => openArchitectProject(hit)}
          onHoverArchitectProject={(hit, hovered) => {
            setArchitectHighlightedKey((current) =>
              hovered ? hit.key : current === hit.key ? null : current
            );
            setHighlightedPlaceId((current) =>
              hovered ? hit.place.id : current === hit.place.id ? null : current
            );
          }}
        />

        {!MAPBOX_TOKEN && (
          <div
            className="v2-state-card"
            role="status">
            <strong>Map preview is unavailable</strong>
            <span>
              Add <code>VITE_MAPBOX_ACCESS_TOKEN</code> to <code>.env</code>. The guide remains available.
            </span>
          </div>
        )}
        {MAPBOX_TOKEN && !mapError && (!mapReady || previewLoading) && (
          <div
            className="v2-loading"
            role="status">
            <span /> Loading map…
          </div>
        )}
        {mapError && MAPBOX_TOKEN && (
          <div
            className="v2-state-card"
            role="alert">
            <strong>The map could not be loaded</strong>
            <span>{mapError}</span>
            <button
              type="button"
              onClick={() => window.location.reload()}>
              Retry
            </button>
          </div>
        )}
        {!isOnline && (
          <div
            className="v2-offline"
            role="status">
            Offline — showing cached guide content
          </div>
        )}
        {isOnline && (bootError || cityLoadError) && (
          <div
            className="v2-offline"
            role="alert">
            <span>{bootError ?? `${cityLoadError} Try choosing the city again.`}</span>
            {bootError ? (
              <button
                type="button"
                className="v2-offline-retry"
                onClick={onRetryBoot}>
                Retry
              </button>
            ) : null}
          </div>
        )}
        {lightbox?.place.photo ? (
          <PhotoLightbox
            place={lightbox.place}
            city={activeCity}
            initialIndex={lightbox.index}
            onClose={closeLightbox}
          />
        ) : null}
        {aboutOpen ? (
          <AboutDialog
            onClose={closeAbout}
            onContact={() => {
              setAboutOpen(false);
              setContactOpen(true);
            }}
          />
        ) : null}
        {contactOpen ? <ContactDialog onClose={closeContact} /> : null}
      </main>
    </PreviewLoadingContext.Provider>
  );
}
