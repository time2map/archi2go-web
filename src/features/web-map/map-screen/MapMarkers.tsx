import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Marker, useControl } from 'react-map-gl/mapbox';
import { CATEGORY_META, placeByline, type CitySummary, type CuratedPlace, type PlacePhoto } from '../places';
import orbitBuildingIcon from './assets/orbit-building.svg';
import { CategoryIcon, Icon, PhotoCredit, V2Image } from './ui';

/** Marker thumb → card src. Handles cache (no onLoad) and a broken thumb URL. */
function PlacePinPhoto({
  photo,
  title,
  tone
}: {
  photo: PlacePhoto;
  title: string;
  tone: string;
}) {
  const urls = [photo.marker, photo.thumb, photo.src].filter(
    (url, index, list) => Boolean(url) && list.indexOf(url) === index
  );
  const [urlIndex, setUrlIndex] = useState(0);
  const [ready, setReady] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const src = urls[urlIndex];

  useEffect(() => {
    setReady(false);
    const frame = requestAnimationFrame(() => {
      const node = imgRef.current;
      if (node?.complete && node.naturalWidth > 0) setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [src]);

  return (
    <span className={`v2-pin-photo tone-${tone}${ready ? ' has-image' : ''}`}>
      <span className="v2-pin-initial">{title.charAt(0)}</span>
      {src ? (
        <img
          key={src}
          ref={imgRef}
          crossOrigin="anonymous"
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setReady(true)}
          onError={() => {
            if (urlIndex + 1 < urls.length) setUrlIndex((current) => current + 1);
          }}
        />
      ) : null}
    </span>
  );
}

export function LocateControl({
  active,
  pending,
  onLocate
}: {
  active: boolean;
  pending: boolean;
  onLocate: () => void;
}) {
  const [container] = useState(() => {
    const element = document.createElement('div');
    element.className = 'mapboxgl-ctrl mapboxgl-ctrl-group v2-locate-control';
    return element;
  });
  useControl(() => ({ onAdd: () => container, onRemove: () => container.remove() }), { position: 'top-right' });
  const label = pending ? 'Finding your location' : active ? 'Center on my location' : 'Show my location';
  return createPortal(
    <button
      type="button"
      className={`v2-locate-toggle${active ? ' is-active' : ''}${pending ? ' is-pending' : ''}`}
      onClick={onLocate}
      aria-pressed={active}
      aria-busy={pending}
      aria-label={label}
      title={label}>
      <Icon name="location" />
    </button>,
    container
  );
}

export function Buildings3DControl({
  enabled,
  active,
  onToggle
}: {
  enabled: boolean;
  active: boolean;
  onToggle: () => void;
}) {
  const [container] = useState(() => {
    const element = document.createElement('div');
    element.className = 'mapboxgl-ctrl mapboxgl-ctrl-group v2-3d-control';
    return element;
  });
  useControl(() => ({ onAdd: () => container, onRemove: () => container.remove() }), { position: 'top-right' });
  return createPortal(
    <button
      type="button"
      className={`v2-3d-toggle${enabled ? ' is-enabled' : ''}${active ? ' is-active' : ''}`}
      onClick={onToggle}
      aria-pressed={enabled}
      aria-label={enabled ? 'Disable 3D buildings' : 'Enable 3D buildings'}
      title={
        !enabled
          ? 'Show 3D buildings'
          : active
            ? 'Hide 3D buildings'
            : '3D buildings will appear when you zoom in closer'
      }>
      3D
    </button>,
    container
  );
}

export function OrbitControl({
  active,
  busy = false,
  busyLabel = 'Preparing orbit',
  disabled = false,
  onToggle
}: {
  active: boolean;
  busy?: boolean;
  busyLabel?: string;
  disabled?: boolean;
  onToggle: () => void;
}) {
  const [container] = useState(() => {
    const element = document.createElement('div');
    element.className = 'mapboxgl-ctrl mapboxgl-ctrl-group v2-orbit-control';
    return element;
  });
  useControl(() => ({ onAdd: () => container, onRemove: () => container.remove() }), { position: 'top-right' });
  const label = busy ? busyLabel : active ? 'Stop camera orbit' : 'Start camera orbit';
  return createPortal(
    <button
      type="button"
      className={`v2-orbit-toggle${active ? ' is-active' : ''}${busy ? ' is-busy' : ''}`}
      onClick={onToggle}
      disabled={disabled}
      aria-pressed={active}
      aria-busy={busy}
      aria-label={label}
      title={busy ? `${busyLabel}…` : active ? 'Stop orbit' : 'Start orbit'}>
      {busy ? (
        <span className="v2-orbit-spinner" aria-hidden="true" />
      ) : (
        <img
          className="v2-orbit-icon"
          src={orbitBuildingIcon}
          alt=""
          aria-hidden="true"
        />
      )}
    </button>,
    container
  );
}

function V2PlaceMarker({
  place,
  selected,
  highlighted,
  filtered,
  dot,
  hoverCard,
  geometryBacked,
  onSelect,
  onHoverChange
}: {
  place: CuratedPlace;
  selected: boolean;
  highlighted: boolean;
  filtered: boolean;
  dot: boolean;
  /** Hover card replaces the small photo — keep stem + white point only. */
  hoverCard: boolean;
  /** Line/area walk places: geometry + marker both accept hover/click. */
  geometryBacked: boolean;
  onSelect: () => void;
  onHoverChange: (hovered: boolean) => void;
}) {
  const category = CATEGORY_META[place.category];
  return (
    <button
      type="button"
      className={`v2-pin is-${place.category}${selected ? ' is-selected' : ''}${highlighted ? ' is-highlighted' : ''}${filtered ? ' is-filtered' : ''}${dot ? ' is-dot' : ''}${hoverCard ? ' is-hover-card' : ''}${geometryBacked ? ' is-geometry-backed' : ''}`}
      aria-label={
        place.photo
          ? `${place.title}, ${category.label}. Photo by ${place.photo.author || 'unknown author'}${place.photo.license ? `, ${place.photo.license}` : ''}`
          : `${place.title}, ${category.label}`
      }
      // No native `title` — credit lives in the hover card (avoids a second OS tooltip).
      aria-pressed={selected}
      onClick={(event) => {
        event.stopPropagation();
        onSelect();
      }}
      onMouseEnter={() => onHoverChange(true)}
      onMouseLeave={() => onHoverChange(false)}>
      {dot ? null : (
        <>
          <span className="v2-pin-body">
            <span className="v2-pin-frame">
              {place.photo ? (
                <PlacePinPhoto photo={place.photo} title={place.title} tone={place.placeholderTone} />
              ) : (
                <span className={`v2-pin-photo tone-${place.placeholderTone}`}>
                  <span className="v2-pin-initial">{place.title.charAt(0)}</span>
                </span>
              )}
            </span>
          </span>
          <span className="v2-pin-stem" />
        </>
      )}
      <span className="v2-pin-point" />
    </button>
  );
}

export const MapPlaceMarker = memo(function MapPlaceMarker({
  place,
  selected,
  highlighted,
  filtered,
  dot,
  hoverCard = false,
  geometryBacked = false,
  onSelect,
  onHoverChange
}: {
  place: CuratedPlace;
  selected: boolean;
  highlighted: boolean;
  filtered: boolean;
  dot: boolean;
  hoverCard?: boolean;
  geometryBacked?: boolean;
  onSelect: (place: CuratedPlace) => void;
  onHoverChange: (placeId: string, hovered: boolean) => void;
}) {
  const selectMarker = useCallback(() => onSelect(place), [onSelect, place]);
  const changeMarkerHover = useCallback(
    (hovered: boolean) => onHoverChange(place.id, hovered),
    [onHoverChange, place.id]
  );

  return (
    <Marker
      longitude={place.coordinates[0]}
      latitude={place.coordinates[1]}
      anchor="bottom"
      // City pins sit at 4; hover/selected places must stack above them in Between cities.
      style={{ zIndex: selected ? 6 : highlighted || hoverCard ? 5 : filtered ? 0 : dot ? 0 : 1 }}>
      <V2PlaceMarker
        place={place}
        selected={selected}
        highlighted={highlighted}
        filtered={filtered}
        dot={dot}
        hoverCard={hoverCard}
        geometryBacked={geometryBacked}
        onSelect={selectMarker}
        onHoverChange={changeMarkerHover}
      />
    </Marker>
  );
});

function CityPinPhoto({ city }: { city: CitySummary }) {
  const urls = [city.cover?.marker, city.cover?.thumb, city.cover?.src].filter(
    (url, index, list): url is string => Boolean(url) && list.indexOf(url) === index
  );
  const [urlIndex, setUrlIndex] = useState(0);
  const [ready, setReady] = useState(false);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const src = urls[urlIndex];

  useEffect(() => {
    setReady(false);
    const frame = requestAnimationFrame(() => {
      const node = imgRef.current;
      if (node?.complete && node.naturalWidth > 0) setReady(true);
    });
    return () => cancelAnimationFrame(frame);
  }, [src]);

  return (
    <span className={`v2-city-pin-image${ready ? ' has-image' : ''}`}>
      <span className="v2-city-pin-initial">{city.name.charAt(0)}</span>
      {src ? (
        <img
          key={src}
          ref={imgRef}
          crossOrigin="anonymous"
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          onLoad={() => setReady(true)}
          onError={() => {
            if (urlIndex + 1 < urls.length) setUrlIndex((current) => current + 1);
          }}
        />
      ) : null}
    </span>
  );
}

export const MapCityMarker = memo(function MapCityMarker({
  city,
  onSelect
}: {
  city: CitySummary;
  onSelect: (cityId: string) => void;
}) {
  return (
    <Marker longitude={city.center[0]} latitude={city.center[1]} anchor="bottom" style={{ zIndex: 4 }}>
      <button
        type="button"
        className="v2-city-pin"
        aria-label={`Open ${city.name}`}
        onClick={(event) => {
          event.stopPropagation();
          onSelect(city.id);
        }}>
        <span className="v2-city-pin-photo" aria-hidden="true">
          <span className="v2-city-pin-frame">
            <CityPinPhoto city={city} />
          </span>
          <span className="v2-city-pin-stem" />
          <span className="v2-city-pin-point" />
        </span>
        <span className="v2-city-pin-label">
          <strong>{city.name}</strong>
        </span>
      </button>
    </Marker>
  );
});

export function HoverPreview({
  place,
  onSelect
}: {
  place: CuratedPlace;
  onSelect: (place: CuratedPlace) => void;
}) {
  const [photoFailed, setPhotoFailed] = useState(false);
  const category = CATEGORY_META[place.category];
  const byline = placeByline(place);
  return (
    <button
      type="button"
      className="v2-hover-card"
      aria-label={`Open ${place.title}`}
      onClick={(event) => {
        event.stopPropagation();
        onSelect(place);
      }}>
      <span
        className={`v2-hover-thumb tone-${place.placeholderTone}`}
        aria-hidden="true">
        {place.photo && !photoFailed ? (
          <V2Image
            src={place.photo.thumb || place.photo.marker}
            onFail={() => setPhotoFailed(true)}
          />
        ) : (
          place.title.charAt(0)
        )}
      </span>
      <span className="v2-hover-copy">
        <small>
          <CategoryIcon category={place.category} />
          {category.label}
        </small>
        <strong>{place.title}</strong>
        {byline ? <span>{byline}</span> : null}
        {place.photo && !photoFailed ? <PhotoCredit photo={place.photo} linked={false} /> : null}
      </span>
    </button>
  );
}
