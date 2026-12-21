import {
  Fragment,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type Ref
} from 'react';
import { Archi2goLogo } from '../Archi2goLogo';
import { Time2mapMark } from '../Time2mapMark';
import { WORLD_CITY_ID } from '../data/adapt';
import type { ArchitectSummary } from '../data/cityData';
import type { CitySummary, CuratedCity, CuratedPlace } from '../places';
import { AppMenu } from './AppMenu';
import { ArchitectsFilter } from './ArchitectsFilter';
import {
  FILTERS,
  type CategoryFilter,
  type SheetLevel
} from './config';
import type { PlaceSearchResult, SearchSection } from './placeSearch';
import { ArchitectsPanel } from './ArchitectsPanel';
import type { ArchitectCollection } from './architectFixtures';
import type { GlobalPlaceHit } from './globalPlaceSearch';
import { PlaceCard } from './PlaceCard';
import { PlaceDetail } from './PlaceDetail';
import { CategoryIcon, Icon, PlaceListSkeleton } from './ui';
import type { MobileSheetApi } from './useMobileSheet';

export function PlacesSidebar({
  activeCity,
  isWorldMode,
  resultCount,
  resultsVersion,
  sequenceLabel,
  detailPlace,
  detailCity,
  detailBackLabel,
  freezeList,
  cityPending,
  previewLoading: _previewLoading,
  loadingMode: _loadingMode,
  search,
  availableFilters,
  activeCategory,
  featuredBureaus,
  selectedBureaus,
  featuredBureausLoading,
  featuredBureausError,
  bureauFilterError,
  query,
  searchResultsQuery = null,
  highlightedPlaceId,
  previewPlaceId,
  isMobileSheet,
  sheetLevel,
  sheet,
  onSelectPlace,
  previousPlace,
  nextPlace,
  placePosition,
  placeCount,
  onNavigatePlace,
  onClearSelection,
  onChangeCategory,
  onToggleBureau,
  onSelectAllBureaus,
  onClearBureaus,
  onArchitectsFilterOpen,
  searchPanelOpen = false,
  onExitSearchResults,
  onOpenPhoto,
  onOpenAbout,
  onOpenContact,
  onSetHighlightedPlaceId,
  architectsMode = false,
  architects = [],
  architectQuery = '',
  selectedArchitect = null,
  architectProjects = [],
  architectCatalogLoading = false,
  architectProjectsLoading = false,
  architectProjectKey = null,
  architectHighlightedKey = null,
  onChangeArchitectQuery,
  onSelectArchitect,
  onBackToArchitects,
  onSelectArchitectProject,
  onHoverArchitectProject,
  onShowOnMap,
  onExploreCity,
  onOpenArchitect,
  searchScrim = false,
  onDismissSearch,
  scrollToPlaceId = null,
  onScrollToPlaceDone
}: {
  /** @deprecated City switch moved to map search; kept optional for call-site compatibility. */
  cities?: CitySummary[];
  activeCity: CuratedCity;
  isWorldMode: boolean;
  resultCount: number;
  resultsVersion: number;
  sequenceLabel: string;
  detailPlace: CuratedPlace | null;
  /** When reading a search hit, the place may belong to another guide. */
  detailCity?: CuratedCity | null;
  detailBackLabel?: string;
  freezeList: boolean;
  cityPending: boolean;
  previewLoading?: boolean;
  loadingMode?: 'cities' | 'photos' | 'list' | 'all' | 'off';
  search: PlaceSearchResult;
  availableFilters: typeof FILTERS;
  activeCategory: CategoryFilter;
  featuredBureaus: ArchitectSummary[];
  selectedBureaus: ArchitectSummary[];
  featuredBureausLoading: boolean;
  featuredBureausError: string | null;
  bureauFilterError: string | null;
  query: string;
  /** Non-null when the left rail shows committed global-search results. */
  searchResultsQuery?: string | null;
  highlightedPlaceId: string | null;
  previewPlaceId: string | null;
  isMobileSheet: boolean;
  sheetLevel: SheetLevel;
  sheet: MobileSheetApi;
  onSelectCity?: (cityId: string) => void;
  onSelectPlace: (place: CuratedPlace) => void;
  previousPlace: CuratedPlace | null;
  nextPlace: CuratedPlace | null;
  placePosition: number | null;
  placeCount: number;
  onNavigatePlace: (place: CuratedPlace) => void;
  onClearSelection: (replaceHistory?: boolean) => void;
  onChangeCategory: (category: CategoryFilter) => void;
  onToggleBureau: (bureau: ArchitectSummary) => void;
  onSelectAllBureaus: () => void;
  onClearBureaus: () => void;
  /** Search drop is open, so the architects drop must close. */
  searchPanelOpen?: boolean;
  onArchitectsFilterOpen?: () => void;
  onExitSearchResults?: () => void;
  onOpenPhoto: (index: number) => void;
  onOpenAbout: () => void;
  onOpenContact: () => void;
  onSetHighlightedPlaceId: (updater: string | null | ((current: string | null) => string | null)) => void;
  architectsMode?: boolean;
  architects?: ArchitectCollection[];
  architectQuery?: string;
  selectedArchitect?: ArchitectCollection | null;
  architectProjects?: GlobalPlaceHit[];
  architectCatalogLoading?: boolean;
  architectProjectsLoading?: boolean;
  architectProjectKey?: string | null;
  architectHighlightedKey?: string | null;
  onChangeArchitectQuery?: (query: string) => void;
  onSelectArchitect?: (architect: ArchitectCollection) => void;
  onBackToArchitects?: () => void;
  onSelectArchitectProject?: (hit: GlobalPlaceHit) => void;
  onHoverArchitectProject?: (hit: GlobalPlaceHit, hovered: boolean) => void;
  /** Search reading: fly the map to this place without leaving the article. */
  onShowOnMap?: () => void;
  /** Search reading: open the place's city guide when it differs from the active guide. */
  onExploreCity?: () => void;
  /** Place card: jump to this architect / bureau in Architects mode. */
  onOpenArchitect?: (credit: { id?: string; name: string }) => void;
  /** Dim the guide while search owns the right panel; click returns to the guide. */
  searchScrim?: boolean;
  onDismissSearch?: () => void;
  /** Scroll the place grid so this card is in view (Explore city guide). */
  scrollToPlaceId?: string | null;
  onScrollToPlaceDone?: () => void;
}) {
  const showingSearchResults = searchResultsQuery !== null;
  /** Architects: map place card on the left (not a bureau project). */
  const architectsMapPlaceDetail =
    architectsMode && !architectProjectKey && !detailBackLabel && Boolean(detailPlace);
  const filterBarRef = useRef<HTMLDivElement | null>(null);
  const categoryInfoRef = useRef<HTMLDivElement | null>(null);
  const resultsRef = useRef<HTMLDivElement | null>(null);
  const savedListScrollTopRef = useRef(0);
  const shownDetailPlace = !freezeList ? detailPlace : null;
  const suppressPlaceNav = Boolean(detailBackLabel || architectProjectKey || architectsMapPlaceDetail);
  // Place detail always uses the left panel — in every mode.
  const showPlaceDetail = Boolean(shownDetailPlace);
  // Where the selected tab's underline sits, as a slice of the full-row rule.
  const [rule, setRule] = useState<{ x: number; scale: number } | null>(null);
  const [categoryInfoOpen, setCategoryInfoOpen] = useState(false);
  const [architectsMenuOpen, setArchitectsMenuOpen] = useState(false);
  const [architectsMenuDismiss, setArchitectsMenuDismiss] = useState(false);
  const onArchitectsMenuOpenChange = useCallback((next: boolean) => {
    setArchitectsMenuOpen(next);
    if (!next) setArchitectsMenuDismiss(false);
  }, []);

  useEffect(() => {
    // The outside pointerdown can close the drop before the scrim click lands.
    if (architectsMenuDismiss && !architectsMenuOpen) setArchitectsMenuDismiss(false);
  }, [architectsMenuDismiss, architectsMenuOpen]);

  useEffect(() => {
    if (!categoryInfoOpen) return;
    const dismiss = (event: PointerEvent | KeyboardEvent) => {
      if (event instanceof KeyboardEvent && event.key !== 'Escape') return;
      if (event instanceof PointerEvent && categoryInfoRef.current?.contains(event.target as Node)) return;
      setCategoryInfoOpen(false);
    };
    document.addEventListener('pointerdown', dismiss);
    document.addEventListener('keydown', dismiss);
    return () => {
      document.removeEventListener('pointerdown', dismiss);
      document.removeEventListener('keydown', dismiss);
    };
  }, [categoryInfoOpen]);

  const measureRule = useCallback(() => {
    const bar = filterBarRef.current;
    const active = bar?.querySelector<HTMLElement>('.v2-filters button.is-active');
    if (!bar || !active) {
      setRule((current) => (current ? null : current));
      return;
    }
    const stage = bar.querySelector<HTMLElement>('.v2-filter-stage');
    if (!stage) return;
    const stageBox = stage.getBoundingClientRect();
    // Measured from layout so the underline remains stable while the filter row scrolls.
    const filters = active.parentElement as HTMLElement;
    const tabLeft = filters.getBoundingClientRect().left + active.offsetLeft - filters.scrollLeft;
    const width = stageBox.width;
    if (width <= 0) return;
    // A little wider than the label, so the mark clears the word on both sides.
    const pad = 4;
    const next = {
      x: tabLeft - stageBox.left - pad,
      scale: (active.offsetWidth + pad * 2) / width
    };
    setRule((current) =>
      current &&
      Math.abs(current.x - next.x) < 0.5 &&
      Math.abs(current.scale - next.scale) < 0.001
        ? current
        : next
    );
  }, []);

  // Re-measured when the selected tab, the tab set or the row's size changes (fonts, resize, sheet).
  useLayoutEffect(() => {
    measureRule();
  }, [measureRule, activeCategory, availableFilters, cityPending, shownDetailPlace]);

  useEffect(() => {
    const bar = filterBarRef.current;
    if (!bar) return;
    const observer = new ResizeObserver(measureRule);
    observer.observe(bar);
    const filters = bar.querySelector('.v2-filters');
    filters?.addEventListener('scroll', measureRule, { passive: true });
    void document.fonts?.ready.then(measureRule);
    return () => {
      observer.disconnect();
      filters?.removeEventListener('scroll', measureRule);
    };
  }, [measureRule, cityPending, shownDetailPlace]);

  // A category, query or searched area produces a new card order. Start it at the top before paint.
  useLayoutEffect(() => {
    if (scrollToPlaceId) return;
    const list = resultsRef.current;
    savedListScrollTopRef.current = 0;
    if (list) list.scrollTop = 0;
  }, [activeCategory, query, resultsVersion, scrollToPlaceId]);

  // Opening a detail unmounts the list. Restore the exact previous scroll position when it returns.
  useLayoutEffect(() => {
    if (shownDetailPlace || freezeList) return;
    if (scrollToPlaceId) return;
    const list = resultsRef.current;
    if (list) list.scrollTop = savedListScrollTopRef.current;
  }, [shownDetailPlace, freezeList, scrollToPlaceId]);

  // Explore city guide: land the feed on the target card after the category list mounts.
  useLayoutEffect(() => {
    if (!scrollToPlaceId || shownDetailPlace || freezeList || cityPending) return;
    const row = document.getElementById(`v2-place-${scrollToPlaceId}`);
    const list = resultsRef.current;
    if (!row || !list) return;
    const frame = requestAnimationFrame(() => {
      row.scrollIntoView({ block: 'start', behavior: 'smooth' });
      savedListScrollTopRef.current = list.scrollTop;
      onScrollToPlaceDone?.();
    });
    return () => cancelAnimationFrame(frame);
  }, [
    scrollToPlaceId,
    shownDetailPlace,
    freezeList,
    cityPending,
    activeCategory,
    resultsVersion,
    onScrollToPlaceDone
  ]);

  // A search that falls short says so once, then the list carries on with what is worth seeing instead.
  const shownQuery = query.trim().length > 40 ? `${query.trim().slice(0, 40)}…` : query.trim();
  const categoryLabel = availableFilters.find((filter) => filter.value === activeCategory)?.label ?? 'this category';
  const note = !query.trim()
    ? null
    : search.status === 'other-categories'
      ? { title: `Nothing in ${categoryLabel}`, text: 'These match in other categories.' }
      : search.status === 'similar'
        ? { title: `No exact match for “${shownQuery}”`, text: 'Closest names in this city.' }
        : search.status === 'none'
          ? { title: `Nothing found for “${shownQuery}”`, text: `Here is what we recommend in ${activeCity.name}.` }
          : null;
  // The first section needs no label: the note or the search field already says what it is.
  const sectionHeading = (section: SearchSection, index: number) =>
    index > 0 && section.kind === 'recommended'
      ? `Recommended in ${activeCity.name}`
      : index > 0 && section.kind === 'other-categories'
        ? 'In other categories'
        : null;

  return (
    <aside
      ref={sheet.asideRef as Ref<HTMLElement>}
      className={`v2-sidebar${shownDetailPlace ? ' is-detail' : ''}${isWorldMode ? ' is-world' : ''}`}
      aria-label={shownDetailPlace ? shownDetailPlace.title : `${activeCity.name} places`}
      onPointerDown={isMobileSheet ? sheet.onSheetMouseDown : undefined}
      onClickCapture={sheet.onAsideClickCapture}>
      {searchScrim && onDismissSearch ? (
        <button
          type="button"
          className="v2-sidebar-search-scrim"
          aria-label="Return to city guide"
          onClick={onDismissSearch}
        />
      ) : null}
      {architectsMenuOpen && !showPlaceDetail ? (
        <button
          type="button"
          className="v2-sidebar-architects-scrim"
          aria-label="Close Top Architects"
          onClick={() => setArchitectsMenuDismiss(true)}
        />
      ) : null}
      {isMobileSheet ? (
        <button
          type="button"
          className="v2-sheet-handle"
          onClick={sheet.cycleSheet}
          onKeyDown={(event) => {
            if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return;
            event.preventDefault();
            sheet.stepSheet(event.key === 'ArrowUp' ? 1 : -1);
          }}
          aria-label={sheet.sheetHandleLabel}
          aria-expanded={sheetLevel !== 'peek'}>
          <span />
        </button>
      ) : null}
      {showPlaceDetail && shownDetailPlace ? (
        <PlaceDetail
          key={shownDetailPlace.id}
          place={shownDetailPlace}
          city={detailCity ?? activeCity}
          previousPlace={suppressPlaceNav ? null : previousPlace}
          nextPlace={suppressPlaceNav ? null : nextPlace}
          placePosition={suppressPlaceNav ? null : placePosition}
          placeCount={suppressPlaceNav ? 0 : placeCount}
          sequenceLabel={sequenceLabel}
          onNavigatePlace={onNavigatePlace}
          onBack={() => {
            if (isMobileSheet) sheet.changeSheetLevel('half');
            onClearSelection(true);
          }}
          onOpenPhoto={onOpenPhoto}
          backLabel={
            detailBackLabel ??
            (architectProjectKey || architectsMapPlaceDetail || showingSearchResults ? 'Back' : 'All places')
          }
          onShowOnMap={detailBackLabel ? onShowOnMap : undefined}
          onExploreCity={
            architectProjectKey && detailCity && detailCity.id !== WORLD_CITY_ID
              ? onExploreCity
              : detailBackLabel && detailCity && detailCity.id !== activeCity.id
                ? onExploreCity
                : undefined
          }
          exploreCityLabel={
            architectProjectKey && detailCity && detailCity.id !== WORLD_CITY_ID
              ? `${detailCity.name} city guide`
              : undefined
          }
          onOpenArchitect={onOpenArchitect}
        />
      ) : (
        <>
          <header className="v2-sidebar-header">
            <div className="v2-brand">
              <Archi2goLogo />
              <span className="v2-edition">{architectsMode ? 'Architects' : isWorldMode ? 'Between cities' : 'City guide'}</span>
            </div>

            {/* City switch lives in the map search drop — header only shows current context. */}
            <div className="v2-guide-context" aria-live="polite">
              <strong>{architectsMode ? 'Architects' : isWorldMode ? 'Between cities' : activeCity.name}</strong>
              {!architectsMode && !isWorldMode && activeCity.country ? (
                <small>{activeCity.country}</small>
              ) : !architectsMode && isWorldMode ? (
                <small>Architecture outside city guides</small>
              ) : null}
            </div>

            <AppMenu
              onOpen={() => {
                if (isMobileSheet && sheetLevel === 'peek') sheet.changeSheetLevel('half');
              }}
              onAbout={onOpenAbout}
              onContact={onOpenContact}
            />

            <h1 className="v2-visually-hidden">
              {architectsMode
                ? 'Architects'
                : isWorldMode
                  ? 'Architecture between cities'
                  : `${activeCity.name} places`}
            </h1>

            {!architectsMode ? (
              showingSearchResults ? (
                <div className="v2-between-heading">
                  <span>
                    {searchResultsQuery
                      ? `Results for “${searchResultsQuery.length > 28 ? `${searchResultsQuery.slice(0, 28)}…` : searchResultsQuery}”`
                      : 'Search results'}
                  </span>
                  {onExitSearchResults ? (
                    <button type="button" className="v2-architects-trigger" onClick={onExitSearchResults}>
                      City guide
                    </button>
                  ) : null}
                </div>
              ) : (
                <>
                  <div
                    ref={filterBarRef}
                    className="v2-filter-bar"
                    style={
                      rule
                        ? ({ '--rule-x': `${rule.x}px`, '--rule-scale': rule.scale } as CSSProperties)
                        : undefined
                    }>
                    <div className="v2-filter-stage">
                      <div className="v2-filters" role="group" aria-label="Filter places by category">
                        {availableFilters.map((filter) => (
                          <button
                            key={filter.value}
                            className={activeCategory === filter.value ? 'is-active' : ''}
                            type="button"
                            onClick={() => {
                              onChangeCategory(filter.value);
                              if (resultsRef.current) resultsRef.current.scrollTop = 0;
                            }}
                            aria-pressed={activeCategory === filter.value}>
                            <CategoryIcon category={filter.value} />
                            {filter.label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div ref={categoryInfoRef} className="v2-category-info">
                      <button
                        type="button"
                        className="v2-category-info-trigger"
                        onClick={() => setCategoryInfoOpen((current) => !current)}
                        aria-label="About place categories"
                        aria-expanded={categoryInfoOpen}
                        aria-describedby={categoryInfoOpen ? 'v2-category-info-tooltip' : undefined}>
                        <Icon name="info" />
                      </button>
                      {categoryInfoOpen ? (
                        <div id="v2-category-info-tooltip" className="v2-category-info-tooltip" role="tooltip">
                          <strong>About categories</strong>
                          <dl>
                            {FILTERS.map((filter) => (
                              <div key={filter.value}>
                                <dt>
                                  <CategoryIcon category={filter.value} />
                                  {filter.label}
                                </dt>
                                <dd>{filter.description}</dd>
                              </div>
                            ))}
                          </dl>
                        </div>
                      ) : null}
                    </div>

                    <span
                      className={`v2-filter-rule${rule ? '' : ' is-unmarked'}`}
                      aria-hidden="true"
                    />
                  </div>
                  <ArchitectsFilter
                    featured={featuredBureaus}
                    selected={selectedBureaus}
                    loading={featuredBureausLoading}
                    error={featuredBureausError}
                    onToggle={onToggleBureau}
                    onSelectAll={onSelectAllBureaus}
                    onClear={onClearBureaus}
                    dismissed={Boolean(searchPanelOpen) || architectsMenuDismiss}
                    onOpenChange={onArchitectsMenuOpenChange}
                    onOpen={() => {
                      onArchitectsFilterOpen?.();
                      if (isMobileSheet && sheetLevel !== 'full') sheet.changeSheetLevel('full');
                    }}
                  />
                </>
              )
            ) : null}
          </header>

          {architectsMode ? (
            <ArchitectsPanel
              architects={architects}
              query={architectQuery}
              selectedArchitect={selectedArchitect}
              projects={architectProjects}
              catalogLoading={architectCatalogLoading}
              projectsLoading={architectProjectsLoading}
              selectedProjectKey={architectProjectKey}
              highlightedKey={architectHighlightedKey}
              onChangeQuery={onChangeArchitectQuery ?? (() => undefined)}
              onSelectArchitect={onSelectArchitect ?? (() => undefined)}
              onBackToArchitects={onBackToArchitects ?? (() => undefined)}
              onSelectProject={onSelectArchitectProject ?? (() => undefined)}
              onHoverProject={onHoverArchitectProject ?? (() => undefined)}
            />
          ) : (
            <div
              ref={resultsRef}
              className="v2-results"
              role="region"
              aria-label="Places list"
              aria-live="polite"
              aria-busy={cityPending}
              onScroll={(event) => {
                savedListScrollTopRef.current = event.currentTarget.scrollTop;
              }}>
              {cityPending ? (
                <PlaceListSkeleton />
              ) : bureauFilterError ? (
                <div className="v2-empty">
                  <strong>Couldn’t load architect projects</strong>
                  <span>{bureauFilterError}</span>
                  <button type="button" onClick={onClearBureaus}>
                    Clear architect filter
                  </button>
                </div>
              ) : search.places.length === 0 ? (
                <div className="v2-empty">
                  <strong>
                    {selectedBureaus.length
                      ? 'No projects for this architect filter'
                      : activeCategory !== 'all'
                        ? 'No places in this category'
                        : isWorldMode
                          ? 'No places in this area'
                          : 'No places yet'}
                  </strong>
                  <span>
                    {selectedBureaus.length
                      ? resultCount === 0 && activeCategory !== 'all'
                        ? `No ${categoryLabel.toLowerCase()} projects match the selected ${
                            selectedBureaus.length === 1 ? 'architect' : 'architects'
                          }. Try All or clear the architect filter.`
                        : 'Try another architect, or turn off Filter by map area.'
                      : isWorldMode
                        ? activeCategory !== 'all'
                          ? `No ${categoryLabel.toLowerCase()} places here. Try All, or turn off Filter by map area.`
                          : 'Turn off Filter by map area, or pan to another region.'
                        : activeCategory !== 'all'
                          ? `There are no ${categoryLabel.toLowerCase()} places in ${activeCity.name} yet.`
                          : 'This guide has no places to show.'}
                  </span>
                  {activeCategory !== 'all' ? (
                    <button type="button" onClick={() => onChangeCategory('all')}>
                      Show all places
                    </button>
                  ) : selectedBureaus.length ? (
                    <button type="button" onClick={onClearBureaus}>
                      Clear architect filter
                    </button>
                  ) : null}
                </div>
              ) : (
                <div key={resultsVersion} className="v2-results-body">
                  {note ? (
                    <div className="v2-empty is-note">
                      <strong>{note.title}</strong>
                      <span>{note.text}</span>
                    </div>
                  ) : null}
                  {search.sections.map((section, index) => (
                    <Fragment key={section.kind}>
                      {sectionHeading(section, index) ? (
                        <h2 className="v2-results-heading">{sectionHeading(section, index)}</h2>
                      ) : null}
                      <div className="v2-place-grid">
                        {section.places.map((place) => (
                          <PlaceCard
                            key={place.id}
                            place={place}
                            highlighted={highlightedPlaceId === place.id || previewPlaceId === place.id}
                            onSelect={(selectedPlace) => {
                              savedListScrollTopRef.current = resultsRef.current?.scrollTop ?? 0;
                              onSelectPlace(selectedPlace);
                            }}
                            onMouseEnter={() => onSetHighlightedPlaceId(place.id)}
                            onMouseLeave={() =>
                              onSetHighlightedPlaceId((current) =>
                                current === place.id && previewPlaceId !== place.id ? null : current
                              )
                            }
                          />
                        ))}
                      </div>
                    </Fragment>
                  ))}
                </div>
              )}
            </div>
          )}
        </>
      )}

      <footer className="v2-sidebar-footer">
        <a href="/privacy">Privacy policy</a>
        <a
          className="v2-time2map"
          href="https://time2map.com/"
          target="_blank"
          rel="noreferrer"
          aria-label="time2map — Maps and GIS solutions">
          <span aria-hidden="true">by</span>
          <Time2mapMark className="v2-time2map-mark" />
          <span>time2map</span>
        </a>
      </footer>
    </aside>
  );
}
