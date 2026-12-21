import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { ArchitectSummary } from '../data/cityData';
import { Icon } from './ui';

export function ArchitectsFilter({
  featured,
  selected,
  loading,
  error,
  onToggle,
  onSelectAll,
  onClear,
  onOpen,
  onOpenChange,
  dismissed = false
}: {
  featured: ArchitectSummary[];
  selected: ArchitectSummary[];
  loading: boolean;
  error: string | null;
  onToggle: (architect: ArchitectSummary) => void;
  onSelectAll: () => void;
  onClear: () => void;
  onOpen?: () => void;
  onOpenChange?: (open: boolean) => void;
  /** Another drop, such as search, is open. Only one drop stays open. */
  dismissed?: boolean;
}) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuId = useId();
  const [open, setOpen] = useState(false);
  const selectedIds = new Set(selected.map((architect) => architect.id));
  const allFeaturedSelected = featured.length > 0 && featured.every((architect) => selectedIds.has(architect.id));

  useEffect(() => {
    if (dismissed) setOpen(false);
  }, [dismissed]);

  useEffect(() => {
    onOpenChange?.(open);
  }, [onOpenChange, open]);

  useEffect(() => {
    if (!open) return;
    let dismissClick = false;
    const closeOutside = (event: PointerEvent) => {
      // A drag can swallow the click that belonged to the previous dismiss.
      dismissClick = false;
      const target = event.target;
      if (!(target instanceof Node)) return;
      if (rootRef.current?.contains(target)) return;
      // Category switches update the open drop, so they must not dismiss it.
      if (target instanceof Element && target.closest('.v2-filters')) return;
      dismissClick = true;
      setOpen(false);
    };
    const swallowDismissClick = (event: MouseEvent) => {
      if (!dismissClick) return;
      dismissClick = false;
      // The dismiss click only closes the drop. It must not open a place,
      // change a category, or follow a map pin.
      event.preventDefault();
      event.stopPropagation();
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    // Capture so map pins, sheet gestures, and other stopPropagation handlers
    // cannot swallow the outside click before the menu hears it.
    document.addEventListener('pointerdown', closeOutside, true);
    document.addEventListener('click', swallowDismissClick, true);
    window.addEventListener('keydown', closeOnEscape);
    return () => {
      document.removeEventListener('pointerdown', closeOutside, true);
      document.removeEventListener('click', swallowDismissClick, true);
      window.removeEventListener('keydown', closeOnEscape);
    };
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    const fitMenu = () => {
      const menu = menuRef.current;
      if (!menu) return;
      const top = menu.getBoundingClientRect().top;
      const available = Math.floor(window.innerHeight - top - 10);
      const mobile = window.innerWidth < 820;
      const cap = mobile
        ? Math.min(320, window.innerHeight * 0.42)
        : Math.min(480, window.innerHeight * 0.55);
      const maxHeight = Math.max(132, Math.min(cap, available));
      menu.style.maxHeight = `${maxHeight}px`;
      const options = menu.querySelector<HTMLElement>('.v2-architects-options');
      if (!options) return;
      options.style.maxHeight = `${Math.max(88, maxHeight)}px`;
    };
    fitMenu();
    const observer = new ResizeObserver(fitMenu);
    if (rootRef.current) observer.observe(rootRef.current);
    window.addEventListener('resize', fitMenu);
    // The mobile sheet animates open, so the first measurement can be early.
    const timer = window.setTimeout(fitMenu, 380);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', fitMenu);
      window.clearTimeout(timer);
      if (menuRef.current) {
        menuRef.current.style.maxHeight = '';
        const options = menuRef.current.querySelector<HTMLElement>('.v2-architects-options');
        if (options) options.style.maxHeight = '';
      }
    };
  }, [error, loading, open, selected.length]);

  return (
    <div
      ref={rootRef}
      className={`v2-architects-filter${selected.length ? ' has-selection' : ''}${open ? ' is-open' : ''}`}>
      <div className="v2-architects-filter-head">
        <div className="v2-architects-filter-row">
          <button
            ref={triggerRef}
            type="button"
            className="v2-architects-filter-trigger"
            aria-expanded={open}
            aria-haspopup="listbox"
            aria-controls={open ? menuId : undefined}
            onClick={() => {
              setOpen((current) => {
                if (!current) onOpen?.();
                return !current;
              });
            }}>
            <i className="v2-architects-filter-mark" aria-hidden="true">
              <Icon name="set-square" />
            </i>
            <span>Top Architects</span>
            <Icon name="chevron-down" />
          </button>
          {open && (selected.length || featured.length) ? (
            <div className="v2-architects-filter-actions">
              {selected.length ? (
                <button type="button" onClick={onClear}>
                  Clear
                </button>
              ) : null}
              {featured.length ? (
                <button type="button" disabled={allFeaturedSelected} onClick={onSelectAll}>
                  {allFeaturedSelected ? 'All selected' : 'Select all'}
                </button>
              ) : null}
            </div>
          ) : null}
          {selected.length && !open ? (
            <button
              type="button"
              className="v2-architects-filter-clear"
              aria-label="Clear architect filters"
              onClick={onClear}>
              <Icon name="close" />
            </button>
          ) : null}
        </div>

        {open ? (
          <div ref={menuRef} className="v2-architects-menu" id={menuId}>
            {error && !featured.length ? (
              <div className="v2-architects-menu-state">Architects are unavailable</div>
            ) : (
              <div
                className="v2-architects-options"
                role="listbox"
                aria-multiselectable="true"
                aria-label="Top Architects"
                aria-busy={loading || undefined}>
                {featured.length
                  ? featured.map((architect) => {
                      const active = selectedIds.has(architect.id);
                      return (
                        <button
                          key={architect.id}
                          type="button"
                          role="option"
                          aria-selected={active}
                          className={active ? 'is-selected' : ''}
                          onClick={() => onToggle(architect)}>
                          <span className="v2-architects-option-check" aria-hidden="true">
                            {active ? <Icon name="check" /> : null}
                          </span>
                          <span>
                            <strong>{architect.name}</strong>
                            {loading ? (
                              <small>
                                <span className="v2-skel-line is-projects" aria-hidden="true" />
                                <span className="v2-visually-hidden">Loading project count</span>
                              </small>
                            ) : (
                              <small>
                                {architect.projectCount}{' '}
                                {architect.projectCount === 1 ? 'project' : 'projects'}
                              </small>
                            )}
                          </span>
                        </button>
                      );
                    })
                  : loading
                    ? Array.from({ length: 10 }, (_, index) => (
                        <div key={index} className="v2-architects-option-skeleton" aria-hidden="true">
                          <span className="v2-architects-option-check" />
                          <span>
                            <span className="v2-skel-line is-title" />
                            <span className="v2-skel-line is-projects" />
                          </span>
                        </div>
                      ))
                    : null}
              </div>
            )}
          </div>
        ) : null}
      </div>

      {selected.length ? (
        <div
          className={`v2-architects-chips${open ? ' is-reserved' : ''}`}
          aria-label={open ? undefined : 'Selected architects'}
          aria-hidden={open || undefined}>
          {selected.map((architect) => (
            <span key={architect.id} className="v2-architects-chip">
              <span>{architect.name}</span>
              <button
                type="button"
                className="v2-architects-chip-remove"
                aria-label={`Remove ${architect.name} filter`}
                tabIndex={open ? -1 : undefined}
                onClick={() => onToggle(architect)}>
                <Icon name="close" />
              </button>
            </span>
          ))}
        </div>
      ) : null}
    </div>
  );
}
