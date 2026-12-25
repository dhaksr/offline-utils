// The look of the map. Data layout: https://openmaptiles.org/schema/
const LIGHT = {
  land: '#f4f0e6', wood: '#cfe0bd', grass: '#dcebc9', sand: '#f3e6bf', ice: '#eef5f8', town: '#ebe5d8', site: '#e9e2ee',
  water: '#a5cfe3', building: '#ded5c5', buildingLine: '#cdc2ae', major: '#f7c873', majorLine: '#d99b3c', mid: '#fbe6a9', midLine: '#d3b66e',
  minor: '#ffffff', minorLine: '#cfc6b4', path: '#b5673a', rail: '#8f8a94', border: '#8c7f9c',
  text: '#33312c', soft: '#6a655a', halo: '#fffdf7', waterText: '#2e6a8a', parkText: '#3f6b32',
  transit: '#1f5fbf', food: '#c2571a', stay: '#7b4bab', health: '#c42b3a', sight: '#22784e', other: '#75705f'
};
const DARK = {
  land: '#1d2026', wood: '#21322a', grass: '#24352a', sand: '#3a3527', ice: '#2c353c', town: '#23262d', site: '#2a2732',
  water: '#123648', building: '#2e323a', buildingLine: '#3b404a', major: '#8f6a2c', majorLine: '#5c451f', mid: '#6d5a31', midLine: '#463b24',
  minor: '#454a55', minorLine: '#2b2f37', path: '#c98b62', rail: '#747784', border: '#8f86a5',
  text: '#ece8de', soft: '#b1ada2', halo: '#16181d', waterText: '#8cc4df', parkText: '#9ecb8e',
  transit: '#7db1ff', food: '#f0a271', stay: '#c6a0ee', health: '#ff8d95', sight: '#7fd2a6', other: '#a9a598'
};

const FONT = ['Noto Sans Regular'];
const latin = ['coalesce', ['get', 'name:latin'], ['get', 'name_en'], ['get', 'name']];
// The local spelling goes underneath, to match signs in the street.
const name = ['case',
  ['all', ['has', 'name:nonlatin'], ['is-supported-script', ['get', 'name:nonlatin']], ['!=', latin, ['get', 'name:nonlatin']]],
  ['concat', latin, '\n', ['get', 'name:nonlatin']], latin];
const zoom = (...stops) => ['interpolate', ['exponential', 1.5], ['zoom'], ...stops];
const isClass = (...c) => ['match', ['get', 'class'], c, true, false];
const line = ['!=', ['geometry-type'], 'Polygon'];
const tunnel = ['==', ['get', 'brunnel'], 'tunnel'];

export function mapStyle(dark, base) {
  const c = dark ? DARK : LIGHT;
  const fill = (id, from, color, filter, more = {}) => ({ id, type: 'fill', source: 'osm', 'source-layer': from, ...(filter && { filter }), paint: { 'fill-color': color, ...more } });
  const road = (id, classes, color, width, more = {}, minzoom = 4) => ({
    id, type: 'line', source: 'osm', 'source-layer': 'transportation', minzoom,
    filter: ['all', line, isClass(...classes)],
    layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': color, 'line-width': width, 'line-opacity': ['case', tunnel, .45, 1], ...more }
  });
  const label = (id, from, size, color, more = {}) => ({
    id, type: 'symbol', source: 'osm', 'source-layer': from, ...(more.filter && { filter: more.filter }), minzoom: more.minzoom || 0,
    layout: { 'text-field': name, 'text-font': FONT, 'text-size': size, 'text-max-width': 8, ...more.layout },
    paint: { 'text-color': color, 'text-halo-color': c.halo, 'text-halo-width': 1.5, ...more.paint }
  });
  const MAJOR = ['motorway', 'trunk'], MID = ['primary', 'secondary'], MINOR = ['tertiary', 'minor'], SMALL = ['service', 'track', 'busway', 'raceway'];
  const poiColor = ['match', ['get', 'class'],
    ['railway', 'bus', 'airport', 'ferry_terminal', 'harbor', 'aerialway', 'entrance'], c.transit,
    ['restaurant', 'cafe', 'fast_food', 'bar', 'beer', 'ice_cream', 'bakery', 'grocery'], c.food,
    ['lodging', 'campsite'], c.stay,
    ['hospital', 'pharmacy', 'doctors', 'dentist', 'police', 'veterinary'], c.health,
    ['attraction', 'museum', 'castle', 'monument', 'park', 'garden', 'zoo', 'theatre', 'art_gallery', 'stadium', 'place_of_worship', 'viewpoint'], c.sight,
    c.other];
  // Crowded places show the best known first and the rest as you zoom in.
  const poi = (id, minzoom, filter) => [
    { id: `${id}-dot`, type: 'circle', source: 'osm', 'source-layer': 'poi', minzoom, filter, paint: { 'circle-radius': zoom(14, 2.5, 18, 5), 'circle-color': poiColor, 'circle-stroke-color': c.halo, 'circle-stroke-width': 1.2 } },
    label(id, 'poi', zoom(14, 11, 18, 13), poiColor, { minzoom, filter: ['all', filter, ['has', 'name']], layout: { 'text-variable-anchor': ['top', 'bottom', 'left', 'right'], 'text-radial-offset': .6, 'text-justify': 'auto', 'text-optional': true, 'symbol-sort-key': ['get', 'rank'] } })
  ];
  const station = ['all', isClass('railway'), ['match', ['get', 'subclass'], ['station', 'subway', 'halt', 'tram_stop'], true, false]];
  return {
    version: 8,
    glyphs: `${base}fonts/{fontstack}/{range}.pbf`,
    sources: { osm: { type: 'vector', tiles: ['saved://{z}/{x}/{y}'], minzoom: 0, maxzoom: 14, attribution: '<a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> © <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">OpenMapTiles</a> Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' } },
    layers: [
      { id: 'land', type: 'background', paint: { 'background-color': c.land } },
      fill('town', 'landuse', c.town, isClass('residential', 'suburb', 'neighbourhood', 'commercial', 'industrial', 'retail')),
      fill('site', 'landuse', c.site, isClass('school', 'university', 'college', 'hospital', 'kindergarten')),
      fill('cover', 'landcover', ['match', ['get', 'class'], 'wood', c.wood, 'sand', c.sand, 'ice', c.ice, c.grass]),
      fill('green', 'landuse', c.grass, isClass('cemetery', 'pitch', 'playground', 'stadium', 'zoo', 'theme_park')),
      fill('park', 'park', c.grass, null, { 'fill-opacity': .7 }),
      fill('water', 'water', c.water, ['!=', ['get', 'brunnel'], 'tunnel']),
      { id: 'stream', type: 'line', source: 'osm', 'source-layer': 'waterway', filter: ['!=', ['get', 'brunnel'], 'tunnel'], paint: { 'line-color': c.water, 'line-width': zoom(8, .5, 14, 1.5, 18, 5) } },
      fill('apron', 'aeroway', c.site, ['==', ['geometry-type'], 'Polygon']),
      { id: 'runway', type: 'line', source: 'osm', 'source-layer': 'aeroway', filter: line, paint: { 'line-color': c.minorLine, 'line-width': zoom(10, 1, 14, 8, 18, 60) } },
      { ...fill('square', 'transportation', c.minor, ['all', ['==', ['geometry-type'], 'Polygon'], ['!=', ['get', 'brunnel'], 'bridge']]), minzoom: 13 },
      { ...fill('building', 'building', c.building, null, { 'fill-outline-color': c.buildingLine, 'fill-opacity': zoom(13, 0, 14.5, 1) }), minzoom: 13 },
      road('path', ['path'], c.path, zoom(13, .6, 16, 1.6, 19, 4), { 'line-dasharray': [2, 1.4] }, 13),
      road('small-line', SMALL, c.minorLine, zoom(13, 1, 16, 5, 19, 17), {}, 13),
      road('minor-line', MINOR, c.minorLine, zoom(11, .6, 14, 4, 16, 11, 19, 36), {}, 11),
      road('mid-line', MID, c.midLine, zoom(8, .6, 12, 3, 14, 7, 16, 16, 19, 46), {}, 8),
      road('major-line', MAJOR, c.majorLine, zoom(5, .6, 10, 3, 14, 9, 16, 19, 19, 52)),
      road('small', SMALL, c.minor, zoom(13, .5, 16, 3.5, 19, 14), {}, 13.5),
      road('minor', MINOR, c.minor, zoom(12, .6, 14, 2.8, 16, 9, 19, 32), {}, 12),
      road('mid', MID, c.mid, zoom(8, .4, 12, 2, 14, 5.4, 16, 13.5, 19, 42), {}, 8),
      road('major', MAJOR, c.major, zoom(5, .4, 10, 2, 14, 7, 16, 16, 19, 48)),
      road('rail', ['rail', 'transit'], c.rail, zoom(10, .5, 14, 1.4, 18, 3), { 'line-opacity': ['case', tunnel, .35, .9] }, 10),
      { id: 'border', type: 'line', source: 'osm', 'source-layer': 'boundary', filter: ['all', ['<=', ['get', 'admin_level'], 4], ['!=', ['get', 'maritime'], 1]], paint: { 'line-color': c.border, 'line-width': ['case', ['==', ['get', 'admin_level'], 2], 1.4, .6], 'line-dasharray': [3, 2] } },
      { id: 'number', type: 'symbol', source: 'osm', 'source-layer': 'housenumber', minzoom: 17, layout: { 'text-field': ['get', 'housenumber'], 'text-font': FONT, 'text-size': 10.5 }, paint: { 'text-color': c.soft, 'text-halo-color': c.halo, 'text-halo-width': 1 } },
      label('street', 'transportation_name', zoom(12, 10, 16, 12.5, 19, 15), c.text, { minzoom: 12, layout: { 'symbol-placement': 'line', 'text-rotation-alignment': 'map' } }),
      label('water-name', 'water_name', 12, c.waterText, { layout: { 'text-letter-spacing': .05 } }),
      ...poi('poi', 16, ['all', ['!', station], ['>', ['get', 'rank'], 6]]),
      ...poi('poi-best', 14.5, ['all', ['!', station], ['<=', ['get', 'rank'], 6]]),
      label('park-name', 'park', 11.5, c.parkText, { minzoom: 12, filter: ['==', ['geometry-type'], 'Point'] }),
      ...poi('station', 12.5, station),
      label('airport', 'aerodrome_label', 12, c.transit, { minzoom: 9 }),
      label('suburb', 'place', zoom(11, 11, 15, 14), c.soft, { minzoom: 11, filter: isClass('suburb', 'quarter', 'neighbourhood', 'hamlet', 'island'), layout: { 'text-letter-spacing': .06, 'symbol-sort-key': ['get', 'rank'] } }),
      label('town-name', 'place', zoom(6, 11, 14, 18), c.text, { minzoom: 6, filter: isClass('town', 'village'), layout: { 'symbol-sort-key': ['get', 'rank'] } }),
      label('city', 'place', zoom(3, 11, 12, 22), c.text, { minzoom: 3, filter: isClass('city'), layout: { 'symbol-sort-key': ['get', 'rank'] } }),
      label('country', 'place', zoom(1, 10, 6, 17), c.soft, { filter: isClass('country'), layout: { 'text-letter-spacing': .08, 'symbol-sort-key': ['get', 'rank'] } })
    ]
  };
}
