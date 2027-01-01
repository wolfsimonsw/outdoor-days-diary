// Kinds of gear for the gear tracker (Mehr → Ausrüstung). Used by the browser
// (global GEAR_KINDS) and by the server's validation (require): keep this the
// one list. `sports` = the sports a kind is used for: the activity form offers
// matching gear first, and the Strava import guesses a new item's kind from
// the activity's sport. `unit` = the usual service interval unit.
(function (list) {
  if (typeof module !== 'undefined' && module.exports) module.exports = list;
  else window.GEAR_KINDS = list;
})([
  { key: 'ski', label: { de: 'Ski', en: 'Skis' }, icon: 'skier', sports: ['ski'], unit: 'days' },
  { key: 'splitboard', label: { de: 'Splitboard', en: 'Splitboard' }, icon: 'snow', sports: ['ski'], unit: 'days' },
  { key: 'snowboard', label: { de: 'Snowboard', en: 'Snowboard' }, icon: 'snow', sports: ['ski'], unit: 'days' },
  { key: 'skiboots', label: { de: 'Skischuhe', en: 'Ski boots' }, icon: 'boot', sports: ['ski'], unit: 'days' },
  { key: 'skins', label: { de: 'Felle', en: 'Skins' }, icon: 'peak', sports: ['ski'], unit: 'days' },
  { key: 'bike', label: { de: 'Fahrrad', en: 'Bike' }, icon: 'bike', sports: ['bike'], unit: 'km' },
  { key: 'shoes', label: { de: 'Laufschuhe', en: 'Running shoes' }, icon: 'run', sports: ['running'], unit: 'km' },
  { key: 'boots', label: { de: 'Bergschuhe', en: 'Hiking boots' }, icon: 'boot', sports: ['hiking', 'climbing'], unit: 'days' },
  { key: 'wing', label: { de: 'Gleitschirm', en: 'Paraglider' }, icon: 'glider', sports: ['paragliding'], unit: 'h' },
  { key: 'harness', label: { de: 'Gurtzeug', en: 'Harness' }, icon: 'glider', sports: ['paragliding'], unit: 'days' },
  { key: 'reserve', label: { de: 'Rettungsschirm', en: 'Reserve' }, icon: 'glider', sports: ['paragliding'], unit: 'days' },
  { key: 'climbingshoes', label: { de: 'Kletterschuhe', en: 'Climbing shoes' }, icon: 'climb', sports: ['climbing'], unit: 'days' },
  { key: 'rope', label: { de: 'Seil', en: 'Rope' }, icon: 'climb', sports: ['climbing'], unit: 'days' },
  { key: 'board', label: { de: 'Board / Boot', en: 'Board / boat' }, icon: 'wave', sports: ['water'], unit: 'days' },
  { key: 'surfboard', label: { de: 'Surfboard', en: 'Surfboard' }, icon: 'surf', sports: ['surfing'], unit: 'days' },
  { key: 'wetsuit', label: { de: 'Neoprenanzug', en: 'Wetsuit' }, icon: 'wave', sports: ['surfing', 'diving', 'water'], unit: 'days' },
  { key: 'divecomputer', label: { de: 'Tauchcomputer', en: 'Dive computer' }, icon: 'mask', sports: ['diving'], unit: 'activities' },
  { key: 'regulator', label: { de: 'Atemregler', en: 'Regulator' }, icon: 'mask', sports: ['diving'], unit: 'activities' },
  { key: 'bcd', label: { de: 'Tarierjacket', en: 'BCD' }, icon: 'mask', sports: ['diving'], unit: 'activities' },
  { key: 'other', label: { de: 'Sonstiges', en: 'Other' }, icon: 'pack', sports: [], unit: 'days' },
]);
