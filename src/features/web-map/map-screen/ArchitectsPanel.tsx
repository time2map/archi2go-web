import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent
} from 'react';
import { WORLD_CITY_ID } from '../data/cityData';
import type { ArchitectCollection } from './architectFixtures';
import type { GlobalPlaceHit } from './globalPlaceSearch';
import { PlaceCard } from './PlaceCard';
import { listPhotoUrl } from './photoUtils';
import { Icon, V2Image } from './ui';

function fold(value: string) {
  return value
    .toLocaleLowerCase()
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** First index letter for A–Z scrubbing (`#` for digits / empty). */
function letterKey(name: string) {
  const folded = fold(name);
  const ch = folded.charAt(0);
  if (!ch) return '#';
  if (/\d/.test(ch)) return '#';
  return ch.toLocaleUpperCase();
}

function architectKind(name: string): 'Architect' | 'Studio' {
  if (/&|,|\bstudio\b|\barchitects\b|\bpartners\b/i.test(name)) return 'Studio';
  return 'Architect';
}

/** Survives PlaceDetail unmounting the architects index and projects list. */
const architectsListScrollMemory = { top: 0 };
const projectsScrollMemory = { architectId: null as string | null, top: 0 };

function ArchitectRow({
  architect,
  onSelect
}: {
  architect: ArchitectCollection;
  onSelect: () => void;
}) {
  const photo = architect.cover;
  const count = architect.projectCount;
  const kind = architectKind(architect.name);
  return (
    <article className="v2-architect-row">
      <button type="button" onClick={onSelect}>
        <span className="v2-architect-row-thumb">
          {photo ? (
            <V2Image src={listPhotoUrl(photo)} alt="" />
          ) : (
            <b aria-hidden="true">{architect.name.charAt(0)}</b>
          )}
        </span>
        <span className="v2-architect-row-copy">
          <strong>{architect.name}</strong>
          <span>
            {kind}, {count} {count === 1 ? 'project' : 'projects'}
          </span>
        </span>
        <Icon name="chevron-right" />
      </button>
    </article>
  );
}

function projectByline(hit: GlobalPlaceHit) {
  const location =
    hit.locationLabel?.trim() || (hit.city.id === WORLD_CITY_ID ? null : hit.city.name);
  return [location, hit.place.year].filter(Boolean).join(', ') || null;
}

/** Left-rail Architects explore mode: featured list, search, then projects for one author. */
export function ArchitectsPanel({
  architects,
  query,
  selectedArchitect,
  projects,
  catalogLoading = false,
  projectsLoading = false,
  selectedProjectKey,
  highlightedKey,
  onChangeQuery,
  onSelectArchitect,
  onBackToArchitects,
  onSelectProject,
  onHoverProject
}: {
  architects: ArchitectCollection[];
  query: string;
  selectedArchitect: ArchitectCollection | null;
  projects: GlobalPlaceHit[];
  catalogLoading?: boolean;
  projectsLoading?: boolean;
  selectedProjectKey: string | null;
  highlightedKey: string | null;
  onChangeQuery: (query: string) => void;
  onSelectArchitect: (architect: ArchitectCollection) => void;
  onBackToArchitects: () => void;
  onSelectProject: (hit: GlobalPlaceHit) => void;
  onHoverProject: (hit: GlobalPlaceHit, hovered: boolean) => void;
}) {
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const projectsScrollRef = useRef<HTMLDivElement | null>(null);
  const alphaRailRef = useRef<HTMLElement | null>(null);
  const letterNodesRef = useRef(new Map<string, HTMLElement>());
  const scrubbingRef = useRef(false);
  const [activeLetter, setActiveLetter] = useState<string | null>(null);
  const [scrubLetter, setScrubLetter] = useState<string | null>(null);

  const filteredArchitects = useMemo(() => {
    const needle = fold(query);
    return needle ? architects.filter((architect) => fold(architect.name).includes(needle)) : architects;
  }, [architects, query]);

  const letterGroups = useMemo(() => {
    const groups = new Map<string, ArchitectCollection[]>();
    for (const architect of filteredArchitects) {
      const key = letterKey(architect.name);
      const bucket = groups.get(key);
      if (bucket) bucket.push(architect);
      else groups.set(key, [architect]);
    }
    const order = (a: string, b: string) => {
      if (a === '#') return -1;
      if (b === '#') return 1;
      return a.localeCompare(b);
    };
    return [...groups.entries()]
      .sort(([a], [b]) => order(a, b))
      .map(([letter, items]) => ({ letter, items }));
  }, [filteredArchitects]);

  const letters = useMemo(() => letterGroups.map((group) => group.letter), [letterGroups]);

  /** Layout Y inside the scroller — ignores sticky header visual offset. */
  const sectionScrollTop = useCallback((section: HTMLElement, scroller: HTMLElement) => {
    return section.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
  }, []);

  const jumpToLetter = useCallback(
    (letter: string) => {
      const section = letterNodesRef.current.get(letter);
      const scroller = scrollRef.current;
      if (!section || !scroller) return;
      setActiveLetter(letter);
      const top = Math.max(0, Math.round(sectionScrollTop(section, scroller)));
      scroller.scrollTo({
        top,
        behavior: scrubbingRef.current ? 'auto' : 'smooth'
      });
    },
    [sectionScrollTop]
  );

  const letterFromPointer = useCallback(
    (clientY: number) => {
      const rail = alphaRailRef.current;
      if (!rail || !letters.length) return null;
      const rect = rail.getBoundingClientRect();
      const ratio = rect.height > 0 ? (clientY - rect.top) / rect.height : 0;
      const clamped = Math.min(1, Math.max(0, ratio));
      const index = Math.min(letters.length - 1, Math.floor(clamped * letters.length));
      return letters[index] ?? null;
    },
    [letters]
  );

  const onAlphaPointerDown = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0 && event.pointerType === 'mouse') return;
      const letter = letterFromPointer(event.clientY);
      if (!letter) return;
      scrubbingRef.current = true;
      setScrubLetter(letter);
      jumpToLetter(letter);
      event.currentTarget.setPointerCapture(event.pointerId);
    },
    [jumpToLetter, letterFromPointer]
  );

  const onAlphaPointerMove = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      if (!scrubbingRef.current) return;
      const letter = letterFromPointer(event.clientY);
      if (!letter || letter === scrubLetter) return;
      setScrubLetter(letter);
      jumpToLetter(letter);
    },
    [jumpToLetter, letterFromPointer, scrubLetter]
  );

  const endAlphaScrub = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!scrubbingRef.current) return;
    scrubbingRef.current = false;
    setScrubLetter(null);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }, []);

  useEffect(() => {
    const scroller = scrollRef.current;
    if (!scroller || selectedArchitect || !letterGroups.length) return;

    const syncActive = () => {
      if (scrubbingRef.current) return;
      const marker = scroller.scrollTop + 8;
      let current = letterGroups[0]?.letter ?? null;
      for (const group of letterGroups) {
        const section = letterNodesRef.current.get(group.letter);
        if (!section) continue;
        if (sectionScrollTop(section, scroller) <= marker) current = group.letter;
        else break;
      }
      setActiveLetter((prev) => (prev === current ? prev : current));
    };

    syncActive();
    scroller.addEventListener('scroll', syncActive, { passive: true });
    return () => scroller.removeEventListener('scroll', syncActive);
  }, [letterGroups, sectionScrollTop, selectedArchitect, filteredArchitects.length]);

  useLayoutEffect(() => {
    if (selectedArchitect) return;
    if (scrollRef.current) scrollRef.current.scrollTop = architectsListScrollMemory.top;
  }, [selectedArchitect, filteredArchitects.length]);

  useLayoutEffect(() => {
    if (!selectedArchitect || !projectsScrollRef.current) return;
    if (projectsScrollMemory.architectId !== selectedArchitect.id) {
      projectsScrollMemory.architectId = selectedArchitect.id;
      projectsScrollMemory.top = 0;
    }
    projectsScrollRef.current.scrollTop = projectsScrollMemory.top;
  }, [selectedArchitect, projects.length, projectsLoading]);

  useEffect(() => {
    if (!letters.length) {
      setActiveLetter(null);
      return;
    }
    setActiveLetter((current) => (current && letters.includes(current) ? current : letters[0]!));
  }, [letters]);

  if (selectedArchitect) {
    return (
      <div className="v2-architects-guide is-projects" aria-label={`${selectedArchitect.name} projects`}>
        <header className="v2-architects-guide-header">
          <div className="v2-architects-projects-bar">
            <button type="button" className="v2-architects-back" onClick={onBackToArchitects}>
              <Icon name="arrow-left" />
              <span>Back</span>
            </button>
          </div>
          <h2>{selectedArchitect.name}</h2>
        </header>
        <div
          ref={projectsScrollRef}
          className="v2-architects-guide-list"
          role="region"
          aria-live="polite"
          onScroll={(event) => {
            projectsScrollMemory.architectId = selectedArchitect.id;
            projectsScrollMemory.top = event.currentTarget.scrollTop;
          }}>
          {projects.length ? (
            <div className="v2-place-grid">
              {projects.map((hit) => (
                <PlaceCard
                  key={hit.key}
                  place={hit.place}
                  byline={projectByline(hit)}
                  highlighted={highlightedKey === hit.key || selectedProjectKey === hit.key}
                  onSelect={() => {
                    projectsScrollMemory.architectId = selectedArchitect.id;
                    projectsScrollMemory.top = projectsScrollRef.current?.scrollTop ?? projectsScrollMemory.top;
                    onSelectProject(hit);
                  }}
                  onMouseEnter={() => onHoverProject(hit, true)}
                  onMouseLeave={() => onHoverProject(hit, false)}
                />
              ))}
            </div>
          ) : projectsLoading ? (
            <div className="v2-architects-empty">
              <strong>Loading projects</strong>
              <span>Fetching places for {selectedArchitect.name}…</span>
            </div>
          ) : (
            <div className="v2-architects-empty">
              <strong>No projects in this area</strong>
              <span>Turn off the map filter or pan to another region.</span>
            </div>
          )}
        </div>
      </div>
    );
  }

  const showAlpha = letters.length > 3;
  const focusLetter = scrubLetter ?? activeLetter;

  return (
    <div className="v2-architects-guide" aria-label="Architects">
      {/* Search input hidden for now — alphabet index is the primary browse. */}
      <header className="v2-architects-guide-header is-search-hidden" hidden>
        <div className="v2-architects-search" role="search">
          <Icon name="search" />
          <label className="v2-visually-hidden" htmlFor="v2-architect-search-input">
            Search architects or studios
          </label>
          <input
            id="v2-architect-search-input"
            type="search"
            value={query}
            onChange={(event) => onChangeQuery(event.target.value)}
            placeholder="Search architects or studios"
            autoComplete="off"
            spellCheck={false}
          />
          {query ? (
            <button type="button" onClick={() => onChangeQuery('')} aria-label="Clear architect search">
              <Icon name="close" />
            </button>
          ) : null}
        </div>
      </header>
      <div className={`v2-architects-index-wrap${showAlpha ? ' has-alpha' : ''}`}>
        <div
          ref={scrollRef}
          className="v2-architects-guide-list"
          role="region"
          aria-live="polite"
          onScroll={(event) => {
            architectsListScrollMemory.top = event.currentTarget.scrollTop;
          }}>
          <div className="v2-architects-section-head">
            <strong>
              {query.trim()
                ? 'Matching architects'
                : catalogLoading && !architects.length
                  ? 'Loading architects and studios…'
                  : 'Explore projects by architects and studios worldwide.'}
            </strong>
          </div>
          {letterGroups.length ? (
            letterGroups.map((group) => {
              const headId = `v2-architect-letter-${group.letter === '#' ? 'num' : group.letter}`;
              return (
                <section
                  key={group.letter}
                  className={`v2-architects-letter-group${
                    focusLetter === group.letter ? ' is-current' : ''
                  }`}
                  aria-labelledby={headId}
                  ref={(node) => {
                    if (node) letterNodesRef.current.set(group.letter, node);
                    else letterNodesRef.current.delete(group.letter);
                  }}>
                  <h3 id={headId} className="v2-architects-letter-head">
                    <span className="v2-architects-letter-mark" aria-hidden="true">
                      {group.letter}
                    </span>
                    <span className="v2-architects-letter-label">{group.letter}</span>
                  </h3>
                  {group.items.map((architect) => (
                    <ArchitectRow
                      key={architect.id}
                      architect={architect}
                      onSelect={() => {
                        architectsListScrollMemory.top = scrollRef.current?.scrollTop ?? 0;
                        onSelectArchitect(architect);
                      }}
                    />
                  ))}
                </section>
              );
            })
          ) : catalogLoading ? (
            <div className="v2-architects-empty">
              <strong>Loading architects</strong>
              <span>Fetching the worldwide index…</span>
            </div>
          ) : (
            <div className="v2-architects-empty">
              <strong>No architects found</strong>
              <span>Try another spelling.</span>
            </div>
          )}
        </div>

        {showAlpha ? (
          <nav
            ref={alphaRailRef}
            className={`v2-architects-alpha${scrubLetter ? ' is-scrubbing' : ''}`}
            aria-label="Jump to letter"
            onPointerDown={onAlphaPointerDown}
            onPointerMove={onAlphaPointerMove}
            onPointerUp={endAlphaScrub}
            onPointerCancel={endAlphaScrub}>
            {letters.map((letter) => (
              <button
                key={letter}
                type="button"
                className={`v2-architects-alpha-letter${focusLetter === letter ? ' is-active' : ''}`}
                tabIndex={-1}
                aria-label={`Jump to ${letter === '#' ? 'numbers' : letter}`}
                onClick={() => jumpToLetter(letter)}>
                {letter}
              </button>
            ))}
            <span className="v2-visually-hidden" aria-live="polite">
              {scrubLetter ? `Letter ${scrubLetter}` : ''}
            </span>
          </nav>
        ) : null}
      </div>
    </div>
  );
}
