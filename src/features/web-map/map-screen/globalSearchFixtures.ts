import type { CuratedCity, CuratedPlace } from '../places';

type DemoPlace = {
  id: string;
  title: string;
  architect: string;
  year: string;
  coordinates: [number, number];
};

const PARIS: DemoPlace[] = [
  { id: 'eiffel-tower', title: 'Eiffel Tower', architect: 'Gustave Eiffel', year: '1889', coordinates: [2.2945, 48.8584] },
  { id: 'centre-pompidou', title: 'Centre Pompidou', architect: 'Renzo Piano, Richard Rogers', year: '1977', coordinates: [2.3522, 48.8606] },
  { id: 'fondation-louis-vuitton', title: 'Fondation Louis Vuitton', architect: 'Frank Gehry', year: '2014', coordinates: [2.2636, 48.8767] },
  { id: 'villa-savoye', title: 'Villa Savoye', architect: 'Le Corbusier', year: '1931', coordinates: [2.0283, 48.9244] }
];

const LONDON: DemoPlace[] = [
  { id: 'barbican-centre', title: 'Barbican Centre', architect: 'Chamberlin, Powell and Bon', year: '1982', coordinates: [-0.0936, 51.5202] },
  { id: 'tate-modern', title: 'Tate Modern', architect: 'Herzog & de Meuron', year: '2000', coordinates: [-0.0994, 51.5076] },
  { id: 'lloyds-building', title: "Lloyd's Building", architect: 'Richard Rogers', year: '1986', coordinates: [-0.0826, 51.5131] },
  { id: 'serpentine-pavilion', title: 'Serpentine Pavilion', architect: 'Annual commission', year: '2000–', coordinates: [-0.2946, 51.5048] }
];

const BETWEEN_CITIES: DemoPlace[] = [
  { id: 'fallingwater', title: 'Fallingwater', architect: 'Frank Lloyd Wright', year: '1939', coordinates: [-79.468, 39.9062] },
  { id: 'casa-da-musica', title: 'Casa da Música', architect: 'OMA', year: '2005', coordinates: [-8.6307, 41.1589] },
  { id: 'vitra-fire-station', title: 'Vitra Fire Station', architect: 'Zaha Hadid', year: '1993', coordinates: [7.6168, 47.602] },
  { id: 'therme-vals', title: 'Therme Vals', architect: 'Peter Zumthor', year: '1996', coordinates: [9.1816, 46.6227] }
];

function demoCity(
  id: string,
  name: string,
  country: string,
  center: [number, number],
  definitions: DemoPlace[],
  seeds: CuratedPlace[]
): CuratedCity {
  const places = definitions.map((definition, index): CuratedPlace => {
    const seed = seeds[index % Math.max(1, seeds.length)];
    return {
      id: `demo-${definition.id}`,
      title: definition.title,
      type: 'Architecture',
      category: 'architecture',
      architect: definition.architect,
      year: definition.year,
      why: 'Demo content for prototyping the global search experience.',
      coordinates: definition.coordinates,
      placeholderTone: seed?.placeholderTone ?? 'slate',
      photo: seed?.photo,
      photos: seed?.photos ?? [],
      sources: []
    };
  });
  return {
    id,
    name,
    country,
    updated: 'Demo',
    placeCount: places.length,
    cover: places[0]?.photo,
    art: '',
    center,
    places
  };
}

/** Local-only catalogue used to build and review the search UX without calling a search API. */
export function createGlobalSearchFixtures(activeCity: CuratedCity): CuratedCity[] {
  const seeds = activeCity.places.filter((place) => place.photo || place.photos.length).slice(0, 4);
  const supportingCities = [
    demoCity('demo-paris', 'Paris', 'France', [2.3522, 48.8566], PARIS, seeds),
    demoCity('demo-london', 'London', 'United Kingdom', [-0.1276, 51.5072], LONDON, seeds),
    demoCity('world', 'Between cities', '', [4.2, 48.2], BETWEEN_CITIES, seeds)
  ];
  return [activeCity, ...supportingCities.filter((city) => city.id !== activeCity.id)];
}
