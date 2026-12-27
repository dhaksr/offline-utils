# offline-utils

Utilities that work offline in a web browser. Open a page once with internet, and it works without it afterwards.

## Offline map

Save a city over Wi-Fi. Later the map shows where you are from the phone's GPS, finds places and streets, and gives walking routes, all without data. On the way it shows the time and distance left, and sounds an alert 500 m before the destination when walking or 1 km before it when moving faster. Browsers stop a page's location when the phone is locked, so for that the map explains how to set an alarm in the iPhone's own Shortcuts app.

- `src/` holds the code, and `npm run build` writes the finished pages to `docs/`, which GitHub Pages serves.
- `npm test` checks the route finder and then uses the pages in several browsers, with a made-up city instead of the real map server.
- `npm start` serves the pages on this computer.

Map data comes from [OpenStreetMap](https://www.openstreetmap.org/copyright) through [OpenFreeMap](https://openfreemap.org), in the [OpenMapTiles](https://www.openmaptiles.org/) layout. Downloads stay within [OpenFreeMap's offline limits](https://openfreemap.org/tos/): 3,000 tiles, 50 MB and four requests at a time. City names come from [GeoNames](https://www.geonames.org/) (CC BY 4.0). Letters are Noto Sans (SIL Open Font License). The map is drawn by [MapLibre](https://maplibre.org/).
