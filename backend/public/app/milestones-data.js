// Milestones (Meilensteine, 1.1.21): the catalogue of firsts in skiing and
// snowboarding – from a toddler's first day on snow to a teen's first race.
// Used by the browser (global MILESTONES, milestones.js) and by the server's
// validation (require, milestones.js): keep this the one list. A stored
// milestone has one of these keys, or 'custom' with its own title.
//   label  German (the source language; the browser shows it through t())
//   group  German group heading (also through t()), in this order on the page
//   sports 'ski' = on skis, 'snowboard' = on a board (the app's sport 'ski'
//          holds both: type snowboard / splitboard is the board)
//   icon   a name of lib.js's icon set
//   auto   rule the browser detects from the logged activities:
//          first_ski (first ski activity that is not on a board),
//          first_snowboard (type snowboard or splitboard),
//          first_tour (type tour or splitboard), days:<n> (n-th ski day),
//          vert1000 (first date with ≥ 1000 hm on skis or board)
(function (list) {
  if (typeof module !== 'undefined' && module.exports) module.exports = list;
  else window.MILESTONES = list;
})([
  // Erste Schritte
  { key: 'first_snow', label: 'Erster Tag im Schnee', group: 'Erste Schritte', sports: ['ski', 'snowboard'], icon: 'snow' },
  { key: 'first_ski_day', label: 'Erster Skitag', group: 'Erste Schritte', sports: ['ski'], icon: 'skier', auto: 'first_ski' },
  { key: 'first_board_day', label: 'Erster Tag auf dem Snowboard', group: 'Erste Schritte', sports: ['snowboard'], icon: 'snow', auto: 'first_snowboard' },
  { key: 'gear_on', label: 'Skischuhe und Ski selbst angezogen', group: 'Erste Schritte', sports: ['ski', 'snowboard'], icon: 'boot' },
  { key: 'get_up', label: 'Nach einem Sturz allein aufgestanden', group: 'Erste Schritte', sports: ['ski', 'snowboard'], icon: 'up' },
  { key: 'snowplough', label: 'Bremsen im Schneepflug („Pizza“)', group: 'Erste Schritte', sports: ['ski'], icon: 'down' },
  { key: 'first_turns', label: 'Erste Kurven', group: 'Erste Schritte', sports: ['ski', 'snowboard'], icon: 'route' },
  { key: 'no_help', label: 'Erste Abfahrt ohne Hilfe (ohne Hand, Stock oder Leine)', group: 'Erste Schritte', sports: ['ski', 'snowboard'], icon: 'check' },
  // Lifte
  { key: 'magic_carpet', label: 'Erste Fahrt mit dem Zauberteppich', group: 'Lifte', sports: ['ski', 'snowboard'], icon: 'lift' },
  { key: 'drag_lift', label: 'Erster Schlepplift (Teller- oder Bügellift)', group: 'Lifte', sports: ['ski'], icon: 'lift' },
  { key: 'chairlift', label: 'Erster Sessellift', group: 'Lifte', sports: ['ski', 'snowboard'], icon: 'lift' },
  { key: 'chairlift_self', label: 'Sessellift selbst ein- und ausgestiegen', group: 'Lifte', sports: ['ski', 'snowboard'], icon: 'lift' },
  { key: 'gondola', label: 'Erste Gondel- oder Seilbahnfahrt', group: 'Lifte', sports: ['ski', 'snowboard'], icon: 'lift' },
  { key: 'top_station', label: 'Zum ersten Mal ganz oben an der Bergstation', group: 'Lifte', sports: ['ski', 'snowboard'], icon: 'peak' },
  // Pisten
  { key: 'first_blue', label: 'Erste blaue Piste', group: 'Auf der Piste', sports: ['ski', 'snowboard'], icon: 'mountain' },
  { key: 'first_red', label: 'Erste rote Piste', group: 'Auf der Piste', sports: ['ski', 'snowboard'], icon: 'mountain' },
  { key: 'first_black', label: 'Erste schwarze Piste', group: 'Auf der Piste', sports: ['ski', 'snowboard'], icon: 'mountain' },
  { key: 'valley_run', label: 'Erste Talabfahrt', group: 'Auf der Piste', sports: ['ski', 'snowboard'], icon: 'down' },
  { key: 'full_day', label: 'Erster ganzer Skitag (Vormittag und Nachmittag)', group: 'Auf der Piste', sports: ['ski', 'snowboard'], icon: 'clock' },
  { key: 'vert_1000', label: 'Erster Tag mit 1000 Höhenmetern', group: 'Auf der Piste', sports: ['ski', 'snowboard'], icon: 'up', auto: 'vert1000' },
  // Können
  { key: 'parallel', label: 'Erster Parallelschwung', group: 'Können', sports: ['ski'], icon: 'skier' },
  { key: 'carving', label: 'Erster Carvingschwung', group: 'Können', sports: ['ski', 'snowboard'], icon: 'speed' },
  { key: 'backwards', label: 'Rückwärtsfahren', group: 'Können', sports: ['ski', 'snowboard'], icon: 'back' },
  { key: 'first_jump', label: 'Erster Sprung', group: 'Können', sports: ['ski', 'snowboard'], icon: 'up' },
  { key: 'snowpark', label: 'Erster Besuch im Snowpark', group: 'Können', sports: ['ski', 'snowboard'], icon: 'flame' },
  { key: 'moguls', label: 'Buckelpiste gemeistert', group: 'Können', sports: ['ski', 'snowboard'], icon: 'wave' },
  { key: 'powder', label: 'Erster Tiefschnee', group: 'Können', sports: ['ski', 'snowboard'], icon: 'snow' },
  { key: 'ski_school', label: 'Skikurs abgeschlossen', group: 'Können', sports: ['ski', 'snowboard'], icon: 'users' },
  { key: 'first_race', label: 'Erstes Skirennen', group: 'Können', sports: ['ski', 'snowboard'], icon: 'clock' },
  // Snowboard
  { key: 'sideslip', label: 'Rutschen auf der Kante (Sideslip)', group: 'Snowboard', sports: ['snowboard'], icon: 'down' },
  { key: 'falling_leaf', label: 'Falling Leaf (Pendeln vor- und rückwärts)', group: 'Snowboard', sports: ['snowboard'], icon: 'wave' },
  { key: 'linked_turns', label: 'Erste verbundene Kurven', group: 'Snowboard', sports: ['snowboard'], icon: 'route' },
  { key: 'board_drag_lift', label: 'Erster Schlepplift mit dem Board', group: 'Snowboard', sports: ['snowboard'], icon: 'lift' },
  { key: 'switch', label: 'Fahren in Switch (andere Fußstellung)', group: 'Snowboard', sports: ['snowboard'], icon: 'back' },
  // Abenteuer
  { key: 'first_tour', label: 'Erste Skitour', group: 'Abenteuer', sports: ['ski', 'snowboard'], icon: 'peak', auto: 'first_tour' },
  { key: 'night_skiing', label: 'Erstes Nachtskifahren', group: 'Abenteuer', sports: ['ski', 'snowboard'], icon: 'clock' },
  { key: 'glacier', label: 'Erster Gletscher', group: 'Abenteuer', sports: ['ski', 'snowboard'], icon: 'mountain' },
  { key: 'abroad', label: 'Erstes Mal Skifahren im Ausland', group: 'Abenteuer', sports: ['ski', 'snowboard'], icon: 'map' },
  { key: 'hut', label: 'Erste Einkehr auf der Hütte', group: 'Abenteuer', sports: ['ski', 'snowboard'], icon: 'heart' },
  { key: 'own_pass', label: 'Erste eigene Saisonkarte', group: 'Abenteuer', sports: ['ski', 'snowboard'], icon: 'ticket' },
  // Skitage (counted from the log)
  { key: 'days_10', label: '10 Skitage', group: 'Skitage', sports: ['ski', 'snowboard'], icon: 'calendar', auto: 'days:10' },
  { key: 'days_25', label: '25 Skitage', group: 'Skitage', sports: ['ski', 'snowboard'], icon: 'calendar', auto: 'days:25' },
  { key: 'days_50', label: '50 Skitage', group: 'Skitage', sports: ['ski', 'snowboard'], icon: 'calendar', auto: 'days:50' },
  { key: 'days_100', label: '100 Skitage', group: 'Skitage', sports: ['ski', 'snowboard'], icon: 'calendar', auto: 'days:100' },
]);
