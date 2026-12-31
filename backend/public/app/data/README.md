# places.json

Ski areas of Austria, Switzerland, Germany, Italy and France (metropolitan,
with Corsica) and the named peaks of the Alps in those countries, used for
the suggestions while typing a place ("Ort") or a summit ("Gipfel / Ziel").

Data © OpenStreetMap contributors, available under the
[Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/)
(https://www.openstreetmap.org/copyright). This file is a derived database:
the names, elevations and positions of `natural=peak` nodes and named
`landuse=winter_sports` areas inside those five countries (peaks only
inside OpenStreetMap's "Alps" region, relation 2698607), plus a few
ski-area names added by hand. It is built with `tools/build-places.js` and
licensed under the ODbL like its source – not under the MIT licence of the
code.

# ../../../src/data/lifts.json

The named lifts (`aerialway` = chair_lift, gondola, cable_car, mixed_lift,
drag_lift, t-bar, j-bar, platter) of the same five countries, each with the
ski areas of places.json whose bounding box holds it, and each area's box
size – the Skiline import recognises a day's ski area from its lift names
with it. Data © OpenStreetMap contributors, ODbL 1.0, a derived database
like places.json; built with `tools/build-lifts.js` (after
build-places.js) and under the ODbL, not the MIT licence.
