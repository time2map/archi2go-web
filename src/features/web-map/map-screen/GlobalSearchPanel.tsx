import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { WORLD_CITY_ID } from '../data/cityData';
import { CATEGORY_META, placeArchitectCredits, placeByline, type CitySummary } from '../places';
import type { GlobalPlaceHit, GlobalPlaceSearchResult, GlobalSearchArchitect } from './globalPlaceSearch';
import { googleMapsUrl, listPhotoUrl, uniqueSources } from './photoUtils';
import { CategoryIcon, Icon, PhotoCredit, SearchResultsSkeleton, V2Image } from './ui';

function hitLocation(hit: GlobalPlaceHit) {
  const { city, place } = hit;
  // Group header already says "Between cities" — only show area (e.g. "Calgary, Canada").
  if (city.id === WORLD_CITY_ID) return place.area?.trim() || '';
  if (place.area) return `${city.name}, ${place.area}`;
  return [city.name, city.country].filter(Boolean).join(', ');
}

function compactLocation(hit: GlobalPlaceHit) {
  const { city, place } = hit;
  if (city.id === WORLD_CITY_ID) return place.area?.trim() || 'Outside city guides';
  if (place.area && place.area.toLocaleLowerCase() !== city.name.toLocaleLowerCase()) {
    return `${city.name}, ${place.area}`;
  }
  return city.name;
}

function SearchResultRow({
  hit,
  active,
  onSelect,
  onHover
}: {
  hit: GlobalPlaceHit;
  active: boolean;
  onSelect: () => void;
  onHover: (hovered: boolean) => void;
}) {
  const { place } = hit;
  const byline = placeByline(place);
  const photo = place.photo ?? place.photos[0];
  const location = hitLocation(hit);
  return (
    <article
      className={`v2-search-row${active ? ' is-active' : ''}`}
      onMouseEnter={() => onHover(true)}
      onMouseLeave={() => onHover(false)}>
      <button type="button" onClick={onSelect}>
        <span className={`v2-search-row-thumb tone-${place.placeholderTone}`}>
          {photo ? <V2Image src={listPhotoUrl(photo)} alt="" /> : <b aria-hidden="true">{place.title.charAt(0)}</b>}
        </span>
        <span className="v2-search-row-copy">
          <strong>{place.title}</strong>
          {location ? <span>{location}</span> : null}
          {byline ? <small>{byline}</small> : null}
        </span>
        <Icon name="chevron-right" />
      </button>
    </article>
  );
}

function ArchitectResultRow({
  architect,
  onSelect
}: {
  architect: GlobalSearchArchitect;
  onSelect: () => void;
}) {
  const photo = architect.cover;
  const count = architect.projectCount;
  const local =
    architect.viewportProjectCount > 0
      ? `${architect.viewportProjectCount} nearby`
      : architect.cityProjectCount > 0
        ? `${architect.cityProjectCount} in this guide`
        : null;
  return (
    <article className="v2-search-row is-architect">
      <button type="button" onClick={onSelect}>
        <span className="v2-search-row-thumb">
          {photo ? <V2Image src={listPhotoUrl(photo)} alt="" /> : <b aria-hidden="true">{architect.name.charAt(0)}</b>}
        </span>
        <span className="v2-search-row-copy">
          <strong>{architect.name}</strong>
          <span>
            {count} {count === 1 ? 'project' : 'projects'}
            {local ? ` · ${local}` : ''}
          </span>
        </span>
        <Icon name="chevron-right" />
      </button>
    </article>
  );
}

function CityResultRow({
  city,
  active,
  onSelect
}: {
  city: CitySummary;
  active: boolean;
  onSelect: () => void;
}) {
  const count = city.placeCount;
  return (
    <article className={`v2-search-row is-city${active ? ' is-active' : ''}`}>
      <button type="button" onClick={onSelect}>
        <span className="v2-search-row-thumb" style={{ backgroundColor: city.art }}>
          {city.cover?.thumb ? (
            <V2Image src={city.cover.thumb} alt="" />
          ) : (
            <b aria-hidden="true">{city.name.charAt(0)}</b>
          )}
        </span>
        <span className="v2-search-row-copy">
          <strong>{city.name}</strong>
          <span>{city.country}</span>
          {count > 0 ? (
            <small>
              {count} {count === 1 ? 'place' : 'places'}
            </small>
          ) : null}
        </span>
        <Icon name="chevron-right" />
      </button>
    </article>
  );
}

function CompactPlaceCard({
  hit,
  activeCityId,
  backLabel = 'Back to results',
  closeOnly = false,
  onBack,
  onExploreCity,
  onOpenPhoto,
  onOpenArchitect
}: {
  hit: GlobalPlaceHit;
  activeCityId?: string | null;
  backLabel?: string;
  /** Map-pin card: category left, close on the right (no Back). */
  closeOnly?: boolean;
  onBack: () => void;
  onExploreCity: () => void;
  onOpenPhoto?: (index: number) => void;
  onOpenArchitect?: (credit: { id?: string; name: string }) => void;
}) {
  const { place, city } = hit;
  const category = CATEGORY_META[place.category];
  const byline = placeByline(place);
  const architectCredits = placeArchitectCredits(place);
  const location = compactLocation(hit);
  const publishers = uniqueSources(place.sources);
  const photos = place.photos.length ? place.photos : place.photo ? [place.photo] : [];
  const photoCount = photos.length;
  const hasGallery = photoCount > 1;
  const [photoIndex, setPhotoIndex] = useState(0);
  const [failedPhotos, setFailedPhotos] = useState<Record<number, boolean>>({});
  const [dragOffset, setDragOffset] = useState(0);
  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragRef = useRef<{ pointerId: number; startX: number; startY: number; axis: 'x' | 'y' | null } | null>(
    null
  );
  const suppressClickRef = useRef(false);
  const photo = photos[photoIndex];
  const showPhoto = Boolean(photo) && !failedPhotos[photoIndex];
  const mapsLabel =
    city.id === WORLD_CITY_ID
      ? (place.area ?? 'Outside city guides')
      : place.area
        ? `${place.area}, ${city.name}`
        : city.name;
  // Already in this city guide — Explore would only reload the same list.
  const canExploreCity = city.id !== WORLD_CITY_ID && city.id !== activeCityId;

  const stepPhoto = useCallback(
    (delta: number) => {
      if (photoCount <= 0) return;
      setPhotoIndex((current) => ((current + delta) % photoCount + photoCount) % photoCount);
    },
    [photoCount]
  );

  useEffect(() => {
    setPhotoIndex(0);
    setFailedPhotos({});
    setDragOffset(0);
  }, [hit.key]);

  return (
    <div className="v2-search-compact" aria-label={place.title}>
      <div className={`v2-search-compact-bar${closeOnly ? ' is-close-only' : ''}`}>
        {closeOnly ? (
          <>
            <span className="v2-search-compact-category">
              <CategoryIcon category={place.category} />
              {category.label}
            </span>
            <button
              type="button"
              className="v2-search-compact-close"
              aria-label="Close"
              onClick={onBack}>
              <Icon name="close" />
            </button>
          </>
        ) : (
          <>
            <button type="button" className="v2-search-compact-back" onClick={onBack}>
              <Icon name="arrow-left" />
              <span>{backLabel}</span>
            </button>
            <span className="v2-search-compact-category">
              <CategoryIcon category={place.category} />
              {category.label}
            </span>
          </>
        )}
      </div>
      <div className="v2-search-compact-scroll">
        {showPhoto && photo && hasGallery ? (
          <div
            className="v2-detail-carousel v2-search-compact-carousel"
            role="region"
            aria-roledescription="carousel"
            aria-label={`Photos of ${place.title}`}
            tabIndex={0}
            onKeyDown={(event) => {
              if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
              event.preventDefault();
              stepPhoto(event.key === 'ArrowRight' ? 1 : -1);
            }}>
            <div
              ref={viewportRef}
              className="v2-detail-viewport"
              onPointerDown={(event: ReactPointerEvent<HTMLDivElement>) => {
                if (event.pointerType === 'mouse' && event.button !== 0) return;
                dragRef.current = {
                  pointerId: event.pointerId,
                  startX: event.clientX,
                  startY: event.clientY,
                  axis: null
                };
                suppressClickRef.current = false;
              }}
              onPointerMove={(event: ReactPointerEvent<HTMLDivElement>) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                const dx = event.clientX - drag.startX;
                const dy = event.clientY - drag.startY;
                if (!drag.axis) {
                  if (Math.abs(dx) < 6 && Math.abs(dy) < 6) return;
                  drag.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
                  if (drag.axis === 'x') event.currentTarget.setPointerCapture(event.pointerId);
                }
                if (drag.axis !== 'x') return;
                suppressClickRef.current = true;
                setDragOffset(dx);
              }}
              onPointerUp={(event: ReactPointerEvent<HTMLDivElement>) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                dragRef.current = null;
                if (drag.axis !== 'x') return;
                const width = viewportRef.current?.clientWidth ?? 1;
                const dx = event.clientX - drag.startX;
                const threshold = Math.min(width * 0.18, 70);
                if (dx < -threshold) stepPhoto(1);
                else if (dx > threshold) stepPhoto(-1);
                setDragOffset(0);
              }}
              onPointerCancel={() => {
                dragRef.current = null;
                setDragOffset(0);
              }}
              onClickCapture={(event) => {
                if (!suppressClickRef.current) return;
                suppressClickRef.current = false;
                event.preventDefault();
                event.stopPropagation();
              }}>
              <div
                className={`v2-detail-track${dragOffset ? ' is-dragging' : ''}`}
                style={{ transform: `translate3d(calc(${-photoIndex * 100}% + ${dragOffset}px), 0, 0)` }}>
                {photos.map((item, index) => (
                  <div
                    key={item.page || index}
                    className={`v2-detail-media v2-detail-slide v2-search-compact-media tone-${place.placeholderTone}`}
                    aria-hidden={index !== photoIndex}>
                    {failedPhotos[index] ? (
                      <span className="v2-detail-slide-fallback">{place.title.charAt(0)}</span>
                    ) : (
                      <V2Image
                        src={item.src || item.thumb || listPhotoUrl(item)}
                        alt={index === photoIndex ? place.title : ''}
                        loading={index === 0 ? 'eager' : 'lazy'}
                        draggable={false}
                        onFail={() => setFailedPhotos((current) => ({ ...current, [index]: true }))}
                      />
                    )}
                  </div>
                ))}
              </div>
            </div>
            <button
              className="v2-detail-nav is-prev"
              type="button"
              onClick={() => stepPhoto(-1)}
              aria-label="Previous photo">
              <Icon name="chevron-left" />
            </button>
            <button
              className="v2-detail-nav is-next"
              type="button"
              onClick={() => stepPhoto(1)}
              aria-label="Next photo">
              <Icon name="chevron-right" />
            </button>
            <div className="v2-detail-photo-count" aria-live="polite">
              {photoIndex + 1} / {photoCount}
            </div>
            {onOpenPhoto ? (
              <button
                className="v2-popup-zoom"
                type="button"
                onClick={() => onOpenPhoto(photoIndex)}
                aria-label={`Open photo ${photoIndex + 1} of ${photoCount} of ${place.title} fullscreen`}>
                <svg className="v2-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M14 4h6v6" />
                  <path d="M10 20H4v-6" />
                  <path d="m20 4-6.5 6.5" />
                  <path d="m4 20 6.5-6.5" />
                </svg>
              </button>
            ) : null}
          </div>
        ) : showPhoto && photo ? (
          <div className={`v2-search-compact-media tone-${place.placeholderTone}`}>
            <V2Image
              src={photo.src || photo.thumb || listPhotoUrl(photo)}
              alt={place.title}
              loading="eager"
              onFail={() => setFailedPhotos((current) => ({ ...current, [photoIndex]: true }))}
            />
            {onOpenPhoto ? (
              <button
                className="v2-popup-zoom"
                type="button"
                onClick={() => onOpenPhoto(photoIndex)}
                aria-label={`Open larger photo of ${place.title}`}>
                <svg className="v2-icon" viewBox="0 0 24 24" aria-hidden="true">
                  <path d="M14 4h6v6" />
                  <path d="M10 20H4v-6" />
                  <path d="m20 4-6.5 6.5" />
                  <path d="m4 20 6.5-6.5" />
                </svg>
              </button>
            ) : null}
          </div>
        ) : (
          <div className={`v2-search-compact-media tone-${place.placeholderTone}`}>
            <b aria-hidden="true">{place.title.charAt(0)}</b>
          </div>
        )}
        {showPhoto && photo ? (
          <p className="v2-search-compact-credit">
            <PhotoCredit photo={photo} />
          </p>
        ) : null}
        <div className="v2-search-compact-body">
          <div className="v2-search-compact-copy">
            <h2>{place.title}</h2>
            {byline ? <p>{byline}</p> : null}
            <small>{location}</small>
          </div>

          {architectCredits.length || place.year || place.area ? (
            <dl className="v2-popup-meta v2-search-compact-meta">
              {architectCredits.length ? (
                <div>
                  <dt>{architectCredits.length > 1 ? 'Architects' : 'Architect'}</dt>
                  <dd
                    className={`v2-popup-meta-architects${architectCredits.length > 1 ? ' is-stack' : ''}`}>
                    {architectCredits.map((credit, index) =>
                      onOpenArchitect ? (
                        <button
                          key={credit.id ?? `${credit.name}-${index}`}
                          type="button"
                          className="v2-popup-meta-link"
                          onClick={() => onOpenArchitect(credit)}>
                          {credit.name}
                        </button>
                      ) : (
                        <span key={credit.id ?? `${credit.name}-${index}`}>{credit.name}</span>
                      )
                    )}
                  </dd>
                </div>
              ) : null}
              {place.year ? (
                <div>
                  <dt>Year</dt>
                  <dd>{place.year}</dd>
                </div>
              ) : null}
              {place.area ? (
                <div>
                  <dt>Area</dt>
                  <dd>{place.area}</dd>
                </div>
              ) : null}
            </dl>
          ) : null}

          {place.why ? <p className="v2-search-compact-story">{place.why}</p> : null}

          <a
            className="v2-popup-directions v2-search-compact-directions"
            href={googleMapsUrl(place)}
            target="_blank"
            rel="noreferrer"
            aria-label={`Open ${place.title} in Google Maps`}>
            <span className="v2-popup-directions-icon">
              <Icon name="location" />
            </span>
            <span className="v2-popup-directions-copy">
              <strong>Open in Google Maps</strong>
              <small>{mapsLabel}</small>
            </span>
            <span className="v2-popup-directions-arrow">
              <Icon name="arrow-up-right" />
            </span>
          </a>

          {publishers.length > 0 ? (
            <section
              className="v2-detail-sources v2-search-compact-sources"
              aria-labelledby="v2-search-compact-sources-title">
              <h3 id="v2-search-compact-sources-title">
                Mentioned in {publishers.length} {publishers.length === 1 ? 'source' : 'sources'}
              </h3>
              <ul>
                {publishers.map((source) => (
                  <li key={source.url}>
                    <a href={source.url} target="_blank" rel="noreferrer">
                      <span>
                        <b>{source.publisher}</b>
                        {source.label !== source.publisher ? <small>{source.label}</small> : null}
                      </span>
                      <Icon name="external" />
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          {canExploreCity ? (
            <button type="button" className="v2-search-compact-read" onClick={onExploreCity}>
              <span>Explore city guide</span>
            </button>
          ) : null}
        </div>
      </div>
    </div>
  );
}

export function GlobalSearchPanel({
  query,
  loading,
  error,
  result,
  selectedHit,
  highlightedKey,
  activeCityId,
  cardBackLabel,
  cardCloseOnly = false,
  cityHits = [],
  onSelectCity,
  onSelectArchitect,
  onSelect,
  onBack,
  onExploreCity,
  onOpenPhoto,
  onOpenArchitect,
  onRetry,
  onHover
}: {
  query: string;
  loading: boolean;
  error: string | null;
  result: GlobalPlaceSearchResult;
  selectedHit: GlobalPlaceHit | null;
  highlightedKey: string | null;
  /** Current guide city — hide Explore when the hit is already there. */
  activeCityId?: string | null;
  /** Compact card back label (search results). */
  cardBackLabel?: string;
  /** Map-pin card: show close on the right instead of Back. */
  cardCloseOnly?: boolean;
  /** City recommendations / matches (frontend), shown above place hits. */
  cityHits?: CitySummary[];
  onSelectCity?: (cityId: string) => void;
  /** Open a bureau from search (`GET /api/architects/{id}`). */
  onSelectArchitect?: (architect: GlobalSearchArchitect) => void;
  onSelect: (hit: GlobalPlaceHit) => void;
  onBack: () => void;
  onExploreCity: () => void;
  onOpenPhoto?: (index: number) => void;
  onOpenArchitect?: (credit: { id?: string; name: string }) => void;
  onRetry: () => void;
  onHover: (hit: GlobalPlaceHit, hovered: boolean) => void;
  onClose: () => void;
  onShowAllOnMap?: () => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const savedScrollRef = useRef(0);
  const userScrollRef = useRef(false);
  const userScrollTimerRef = useRef(0);

  const markUserScroll = () => {
    userScrollRef.current = true;
    window.clearTimeout(userScrollTimerRef.current);
  };
  const releaseUserScroll = () => {
    window.clearTimeout(userScrollTimerRef.current);
    // Momentum scrolling continues after the finger lifts.
    userScrollTimerRef.current = window.setTimeout(() => {
      userScrollRef.current = false;
    }, 450);
  };

  useLayoutEffect(() => {
    if (selectedHit) return;
    if (scrollRef.current) scrollRef.current.scrollTop = savedScrollRef.current;
  }, [selectedHit]);

  useEffect(() => () => window.clearTimeout(userScrollTimerRef.current), []);

  if (selectedHit) {
    return (
      <aside id="v2-global-search-panel" className="v2-search-overlay is-card" aria-label={selectedHit.place.title}>
        <CompactPlaceCard
          key={selectedHit.key}
          hit={selectedHit}
          activeCityId={activeCityId}
          backLabel={cardBackLabel}
          closeOnly={cardCloseOnly}
          onBack={onBack}
          onExploreCity={onExploreCity}
          onOpenPhoto={onOpenPhoto}
          onOpenArchitect={onOpenArchitect}
        />
      </aside>
    );
  }

  const hits = result.hits;
  const architectHits = result.architects;
  const groups = result.groups.length
    ? result.groups
    : hits.length
      ? [{ kind: 'cities' as const, label: 'All locations', hits }]
      : [];
  const shownQuery = query.length > 44 ? `${query.slice(0, 44)}…` : query;
  const showCities = Boolean(onSelectCity && cityHits.length);
  const showArchitects = Boolean(onSelectArchitect && architectHits.length);
  const showPlaces = Boolean(hits.length);
  const hasAny = showCities || showArchitects || showPlaces;
  const isEmpty = Boolean(query) && !loading && !error && !hasAny;
  const statusNote =
    !query || loading || !(hits.length || architectHits.length)
      ? null
      : result.status === 'similar'
        ? `No exact match for “${shownQuery}” — showing close results`
        : null;
  const citiesLabel = query ? 'Cities' : 'Suggested cities';

  return (
    <aside
      id="v2-global-search-panel"
      className="v2-search-overlay"
      aria-label="Search results">
      <div
        ref={scrollRef}
        className="v2-search-overlay-results"
        role="region"
        aria-live="polite"
        aria-busy={loading}
        onPointerDown={markUserScroll}
        onPointerUp={releaseUserScroll}
        onPointerCancel={releaseUserScroll}
        onWheel={() => {
          markUserScroll();
          releaseUserScroll();
        }}
        onScroll={(event) => {
          savedScrollRef.current = event.currentTarget.scrollTop;
          // Layout updates can emit scroll while the first letters are typed. Only a real
          // finger or wheel scroll should drop the keyboard.
          if (!userScrollRef.current) return;
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.id === 'v2-map-search-input') active.blur();
        }}>
        {loading && !hasAny ? (
          <SearchResultsSkeleton />
        ) : error && !hasAny ? (
          <div className="v2-search-overlay-empty" role="status">
            <strong>Search is unavailable</strong>
            <span>{error}</span>
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          </div>
        ) : isEmpty ? (
          <div className="v2-search-overlay-empty" role="status">
            <strong>No cities, places, or architects match “{shownQuery}”</strong>
            <span>Try another spelling or city name.</span>
          </div>
        ) : (
          <>
            {showCities ? (
              <section className="v2-search-overlay-group">
                <h2>{citiesLabel}</h2>
                <div>
                  {cityHits.map((city) => (
                    <CityResultRow
                      key={city.id}
                      city={city}
                      active={city.id === activeCityId}
                      onSelect={() => onSelectCity?.(city.id)}
                    />
                  ))}
                </div>
              </section>
            ) : null}
            {showArchitects ? (
              <section className="v2-search-overlay-group">
                <h2>Architects</h2>
                <div>
                  {architectHits.map((architect) => (
                    <ArchitectResultRow
                      key={architect.id}
                      architect={architect}
                      onSelect={() => onSelectArchitect?.(architect)}
                    />
                  ))}
                </div>
              </section>
            ) : null}
            {statusNote && hits.length ? <div className="v2-search-overlay-note">{statusNote}</div> : null}
            {loading && query && !hits.length ? <SearchResultsSkeleton /> : null}
            {groups.map((group) => (
              <section key={group.kind} className="v2-search-overlay-group">
                <h2>{group.label}</h2>
                <div>
                  {group.hits.map((hit) => (
                    <SearchResultRow
                      key={hit.key}
                      hit={hit}
                      active={highlightedKey === hit.key}
                      onSelect={() => {
                        savedScrollRef.current = scrollRef.current?.scrollTop ?? 0;
                        onSelect(hit);
                      }}
                      onHover={(hovered) => onHover(hit, hovered)}
                    />
                  ))}
                </div>
              </section>
            ))}
          </>
        )}
      </div>
    </aside>
  );
}
