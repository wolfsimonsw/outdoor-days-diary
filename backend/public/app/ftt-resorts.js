// Ski areas included in the Freizeitticket Tirol (FTT) in winter, as listed on
// freizeitticket.at/winter/ski-snowboard/ (32 areas, read 2026-12-20).
// [name saved on the day, official name]. The saved name follows the short
// names already used in the log ("Stubai", "Schlick") so statistics don't
// split one resort into two; the official name is shown next to it.
// Used by the day form (browser global FTT_RESORTS) and by the Excel
// template's dropdown (require() on the server): keep this the one list.
(function (list) {
  if (typeof module !== 'undefined' && module.exports) module.exports = list;
  else window.FTT_RESORTS = list;
})([
  ['Lizum', 'Axamer Lizum'],
  ['Arlberg', 'Ski Arlberg'],
  ['Bergeralm', 'Berger Alm'],
  ['Birkenlift Seefeld', 'Seefeld Birkenlift'],
  ['Burglift Stans', 'Stans Burglift'],
  ['Elferbahnen', 'Elferbahnen Neustift'],
  ['Galtür', 'Silvretta Galtür'],
  ['Geigenbühel', 'Skilift Geigenbühel'],
  ['Glungezer', 'Glungezer'],
  ['Gries im Sellrain', 'Sonnenberglift Gries im Sellrain'],
  ['Hochkössen', 'Hochkössen'],
  ['Hüttegglift Weerberg', 'Hüttegglift Weerberg'],
  ['Ischgl', 'Ischgl'],
  ['Kappl', 'Kappl'],
  ['Katzenkopf Leutasch', 'Katzenkopf Leutasch'],
  ['Kellerjoch', 'Kellerjoch'],
  ['Kinderland Rinn', 'Kinderland Rinn (Archenstadllift)'],
  ['Kolsassberg', 'Skilift Kolsassberg'],
  ['Kühtai', 'Kühtai'],
  ['Milders', 'Sonnenbahn Milders'],
  ['Mutterer Alm', 'Muttereralm'],
  ['Nordkette', 'Nordkette'],
  ['Obergurgl', 'Skiregion Gurgl'],
  ['Patscherkofel', 'Patscherkofel'],
  ['Rangger Köpfl', 'Rangger Köpfl'],
  ['Rosshütte', 'Bergbahnen Rosshütte Seefeld'],
  ['Schlick', 'Schlick 2000'],
  ['Serlesbahn Mieders', 'Serlesbahn Mieders'],
  ['Stubai', 'Stubaier Gletscher'],
  ['Trins', 'Skilift Trins'],
  ['Vögelsberg', 'Vögelsberg Wattens'],
  ['Wattenberg', 'Wildstättlift Wattenberg'],
]);
