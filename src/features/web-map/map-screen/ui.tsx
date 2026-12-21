import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode
} from 'react';
import type { PlacePhoto } from '../places';
import type { IconName } from './config';

export const PreviewLoadingContext = createContext(false);

const CATEGORY_ICONS: Partial<Record<string, IconName>> = {
  architecture: 'modern',
  tourism: 'tourism',
  walk: 'walk'
};

export function CategoryIcon({ category }: { category: string }) {
  const name = CATEGORY_ICONS[category];
  return name ? <Icon name={name} /> : null;
}

export function Icon({ name }: { name: IconName }) {
  const paths: Record<IconName, ReactNode> = {
    'arrow-left': (
      <>
        <path d="M19 12H5" />
        <path d="m12 19-7-7 7-7" />
      </>
    ),
    'arrow-up-right': (
      <>
        <path d="M7 17 17 7" />
        <path d="M8 7h9v9" />
      </>
    ),
    check: <path d="m5 12.5 4.5 4.5L19 7.5" />,
    'chevron-down': <path d="m7 10 5 5 5-5" />,
    'chevron-left': <path d="m15 6-6 6 6 6" />,
    'chevron-right': <path d="m9 6 6 6-6 6" />,
    close: (
      <>
        <path d="M6 6l12 12" />
        <path d="M18 6 6 18" />
      </>
    ),
    external: (
      <>
        <path d="M14 5h5v5" />
        <path d="m10 14 9-9" />
        <path d="M19 13v6H5V5h6" />
      </>
    ),
    info: (
      <>
        <circle cx="12" cy="12" r="9" />
        <path d="M12 11v6" />
        <path d="M12 7h.01" />
      </>
    ),
    location: (
      <>
        <path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" />
        <circle
          cx="12"
          cy="10"
          r="2.5"
        />
      </>
    ),
    menu: (
      <>
        <path d="M4 7h16" />
        <path d="M4 12h16" />
        <path d="M4 17h16" />
      </>
    ),
    message: <path d="M4 5h16v11H10l-6 4V5Z" />,
    modern: (
      <>
        <path d="M4 21V10l9-6v17" />
        <path d="M13 12h7v9" />
        <path d="M2 21h20" />
        <path d="M7 14h3" />
      </>
    ),
    search: (
      <>
        <circle
          cx="11"
          cy="11"
          r="7"
        />
        <path d="m20 20-4-4" />
      </>
    ),
    'set-square': (
      <>
        <path d="M4 4v16h16Z" />
        <path d="M7 11.24V17h5.76Z" />
      </>
    ),
    studio: (
      <>
        <path d="M4 19V7l8-3 8 3v12" />
        <path d="M9 19v-6h6v6" />
        <path d="M9 10h6" />
      </>
    ),
    tourism: (
      <>
        <path d="M3 9h18L12 4Z" />
        <path d="M6 12v6M10 12v6M14 12v6M18 12v6" />
        <path d="M3 20h18" />
      </>
    ),
    walk: (
      <>
        <path d="M5 12h5v9H5Z" />
        <path d="M14 3h5v9h-5Z" />
      </>
    )
  };

  return (
    <svg
      className="v2-icon"
      viewBox="0 0 24 24"
      aria-hidden="true">
      {paths[name]}
    </svg>
  );
}

export function V2Image({
  src,
  alt = '',
  className,
  loading = 'lazy',
  draggable,
  onReady,
  onFail
}: {
  src?: string | null;
  alt?: string;
  className?: string;
  loading?: 'lazy' | 'eager';
  draggable?: boolean;
  onReady?: () => void;
  onFail?: () => void;
}) {
  const previewLoading = useContext(PreviewLoadingContext);
  const imageRef = useRef<HTMLImageElement | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'error'>(src ? 'loading' : 'error');

  useEffect(() => {
    if (!src) {
      setStatus('error');
      return;
    }
    setStatus('loading');
    const node = imageRef.current;
    if (node?.complete && node.naturalWidth > 0) setStatus('ready');
  }, [src]);

  if (previewLoading)
    return (
      <span
        className="v2-skeleton"
        aria-hidden="true"
      />
    );
  if (!src || status === 'error') return null;

  return (
    <>
      {status === 'loading' ? (
        <span
          className="v2-skeleton"
          aria-hidden="true"
        />
      ) : null}
      <img
        ref={imageRef}
        className={`v2-fade-img${status === 'ready' ? ' is-ready' : ''}${className ? ` ${className}` : ''}`}
        // Photo hosts (Wikimedia, Flickr) allow CORS. An anonymous request sends no cookie,
        // and the browser keeps none of the cookies those hosts set in reply.
        crossOrigin="anonymous"
        src={src}
        alt={alt}
        loading={loading}
        decoding="async"
        draggable={draggable}
        onLoad={() => {
          setStatus('ready');
          onReady?.();
        }}
        onError={() => {
          setStatus('error');
          onFail?.();
        }}
      />
    </>
  );
}

export function PhotoCredit({ photo, linked = true }: { photo: PlacePhoto; linked?: boolean }) {
  const author = photo.author || 'Unknown author';
  return (
    <span
      className={`v2-photo-credit${linked ? '' : ' is-plain'}`}
      onClick={linked ? (event) => event.stopPropagation() : undefined}>
      Photo{' '}
      {linked ? (
        <a
          href={photo.page}
          target="_blank"
          rel="noreferrer">
          {author}
        </a>
      ) : (
        author
      )}
      {photo.license ? (
        <>
          {', '}
          {linked && photo.licenseUrl ? (
            <a
              href={photo.licenseUrl}
              target="_blank"
              rel="noreferrer">
              {photo.license}
            </a>
          ) : (
            photo.license
          )}
        </>
      ) : null}
    </span>
  );
}

export function PlaceListSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div
      className="v2-results-skeleton v2-place-grid"
      aria-hidden="true">
      {Array.from({ length: count }, (_, index) => (
        <article
          key={index}
          className="v2-place-row is-skeleton">
          <span className="v2-place-thumb">
            <span className="v2-skeleton" />
          </span>
          <span className="v2-place-copy">
            <span className="v2-skel-line is-title" />
            <span className="v2-skel-line is-meta" />
          </span>
        </article>
      ))}
    </div>
  );
}

/** Mirrors SearchResultRow and fills the fixed-height search drop. */
export function SearchResultsSkeleton({ count = 8 }: { count?: number }) {
  return (
    <div className="v2-search-overlay-loading" role="status" aria-label="Searching">
      <div className="v2-search-overlay-loading-head" aria-hidden="true">
        <span className="v2-skel-line is-kicker" />
      </div>
      <div className="v2-search-overlay-loading-rows" aria-hidden="true">
        {Array.from({ length: count }, (_, index) => (
          <article key={index} className="v2-search-row is-skeleton">
            <div className="v2-search-row-skel">
              <span className="v2-search-row-thumb">
                <span className="v2-skeleton" />
              </span>
              <span className="v2-search-row-copy">
                <span className="v2-skel-line is-title" />
                <span className="v2-skel-line is-kicker" />
                <span className="v2-skel-line is-meta" />
              </span>
              <span className="v2-skel-line is-chevron" />
            </div>
          </article>
        ))}
      </div>
    </div>
  );
}

export function CityListSkeleton({ count = 8 }: { count?: number }) {
  return (
    <>
      {Array.from({ length: count }, (_, index) => (
        <li
          key={index}
          className="is-skeleton"
          aria-hidden="true">
          <span className="v2-city-thumb">
            <span className="v2-skeleton" />
          </span>
          <span className="v2-city-option-copy">
            <span className="v2-skel-line is-title" />
            <span className="v2-skel-line is-meta" />
          </span>
          <span className="v2-skel-line is-count" />
        </li>
      ))}
    </>
  );
}
