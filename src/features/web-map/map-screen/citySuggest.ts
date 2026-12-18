import type { CitySummary } from '../places';

const DEFAULT_LIMIT = 10;

function fold(value: string) {
  return value.trim().toLocaleLowerCase();
}

function rankCityMatch(city: CitySummary, q: string): number {
  const name = fold(city.name);
  const country = fold(city.country);
  // Prefer prefix on the city name — single-letter "c" should not hit Paris / Bordeaux.
  if (name.startsWith(q)) return 0;
  // Longer queries may match a later word ("de meuron") or the country.
  if (q.length >= 2 && name.split(/\s+/).some((word) => word.startsWith(q))) return 1;
  if (q.length >= 3 && name.includes(q)) return 2;
  if (q.length >= 3 && country.startsWith(q)) return 3;
  if (q.length >= 4 && country.includes(q)) return 4;
  return -1;
}

/** Frontend city suggestions for the map search drop (top-N / tight name filter). */
export function suggestCities(
  cities: readonly CitySummary[],
  query: string,
  limit = DEFAULT_LIMIT
): CitySummary[] {
  const q = fold(query);
  if (!q) return [...cities].slice(0, limit);

  return cities
    .map((city) => ({ city, score: rankCityMatch(city, q) }))
    .filter((entry) => entry.score >= 0)
    .sort(
      (a, b) =>
        a.score - b.score || a.city.name.localeCompare(b.city.name, undefined, { sensitivity: 'base' })
    )
    .slice(0, limit)
    .map((entry) => entry.city);
}
