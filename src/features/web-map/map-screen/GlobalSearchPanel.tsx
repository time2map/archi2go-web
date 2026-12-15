import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { WORLD_CITY_ID } from '../data/cityData';
import { CATEGORY_META, placeArchitectCredits, placeByline } from '../places';
import type { ArchitectCollection } from './architectFixtures';
import type { GlobalPlaceHit, GlobalPlaceSearchResult } from './globalPlaceSearch';
import { googleMapsUrl, listPhotoUrl, uniqueSources } from './photoUtils';
import { Icon, PhotoCredit, SearchResultsSkeleton, V2Image } from './ui';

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
  architect: ArchitectCollection;
  onSelect: () => void;
}) {
  const photo = architect.cover;
  const count = architect.projectCount;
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
          </span>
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
      setPhotoIndex((current) => Math.min(photoCount - 1, Math.max(0, current + delta)));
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
            <span className="v2-search-compact-category">{category.label}</span>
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
            <span className="v2-search-compact-category">{category.label}</span>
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
                const atEdge = (photoIndex === 0 && dx > 0) || (photoIndex === photoCount - 1 && dx < 0);
                setDragOffset(atEdge ? dx / 3 : dx);
              }}
              onPointerUp={(event: ReactPointerEvent<HTMLDivElement>) => {
                const drag = dragRef.current;
                if (!drag || drag.pointerId !== event.pointerId) return;
                dragRef.current = null;
                if (drag.axis !== 'x') return;
                const width = viewportRef.current?.clientWidth ?? 1;
                const dx = event.clientX - drag.startX;
                const threshold = Math.min(width * 0.18, 70);
                if (dx < -threshold && photoIndex < photoCount - 1) stepPhoto(1);
                else if (dx > threshold && photoIndex > 0) stepPhoto(-1);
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
            {photoIndex > 0 ? (
              <button
                className="v2-detail-nav is-prev"
                type="button"
                onClick={() => stepPhoto(-1)}
                aria-label="Previous photo">
                <Icon name="chevron-left" />
              </button>
            ) : null}
            {photoIndex < photoCount - 1 ? (
              <button
                className="v2-detail-nav is-next"
                type="button"
                onClick={() => stepPhoto(1)}
                aria-label="Next photo">
                <Icon name="chevron-right" />
              </button>
            ) : null}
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
  architectHits = [],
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
  /** Architects mode only: bureau matches listed above places. */
  architectHits?: ArchitectCollection[];
  onSelectArchitect?: (architect: ArchitectCollection) => void;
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

  useLayoutEffect(() => {
    if (selectedHit) return;
    if (scrollRef.current) scrollRef.current.scrollTop = savedScrollRef.current;
  }, [selectedHit]);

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
  const groups = result.groups.length
    ? result.groups
    : hits.length
      ? [{ kind: 'cities' as const, label: 'All locations', hits }]
      : [];
  const shownQuery = query.length > 44 ? `${query.slice(0, 44)}…` : query;
  const showArchitects = Boolean(onSelectArchitect && architectHits.length);
  const isEmpty = Boolean(query) && !loading && !error && !hits.length && !showArchitects;
  const statusNote =
    !query || loading || !hits.length
      ? null
      : result.status === 'similar'
        ? `No exact match for “${shownQuery}” — showing close results`
        : null;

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
        onScroll={(event) => {
          savedScrollRef.current = event.currentTarget.scrollTop;
          // Scrolling results: dismiss the soft keyboard so more of the list is visible.
          const active = document.activeElement;
          if (active instanceof HTMLElement && active.id === 'v2-map-search-input') active.blur();
        }}>
        {loading && !hits.length && !showArchitects ? (
          <SearchResultsSkeleton />
        ) : error && !showArchitects ? (
          <div className="v2-search-overlay-empty" role="status">
            <strong>Search is unavailable</strong>
            <span>{error}</span>
            <button type="button" onClick={onRetry}>
              Try again
            </button>
          </div>
        ) : isEmpty ? (
          <div className="v2-search-overlay-empty" role="status">
            <strong>
              {onSelectArchitect ? 'No architects or places match' : 'No places match'} “{shownQuery}”
            </strong>
            <span>Try another spelling, architect, or city name.</span>
          </div>
        ) : (
          <>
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
            {loading && !hits.length ? <SearchResultsSkeleton /> : null}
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
