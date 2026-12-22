// Approximate coordinates of ski areas and touring spots that appear in the
// imported log, so days without a GPS track still get a pin on the map.
// These are hand-entered, rough (resort base/centre, within a few km) and
// marked coord_source = 'approx' on the day; a recorded track or a pin the
// user sets replaces them. Unknown names get no pin rather than a guess.
//
// keys: lowercase substrings matched against the day's location; the first
// entry with a matching key wins, so more specific names come first.
const PLACES = [
  // Japan
  { name: 'Hakuba Happo-One', keys: ['happo'], lat: 36.6990, lon: 137.8320 },
  { name: 'Hakuba 47', keys: ['hakuba 47'], lat: 36.7210, lon: 137.8160 },
  { name: 'Hakuba Tsugaike', keys: ['tsugaike'], lat: 36.7700, lon: 137.8300 },
  { name: 'Hakuba Cortina', keys: ['cortina'], lat: 36.8270, lon: 137.8510 },
  { name: 'Madarao Kogen', keys: ['madarao'], lat: 36.8600, lon: 138.2890 },
  { name: 'Nozawa Onsen', keys: ['nozawa'], lat: 36.9220, lon: 138.4470 },
  { name: 'Togari Onsen', keys: ['togari'], lat: 36.9300, lon: 138.3800 },

  // Glaciers & big resorts
  { name: 'Sölden', keys: ['sölden', 'solden'], lat: 46.9655, lon: 11.0076 },
  { name: 'Obergurgl', keys: ['obergurgl', 'obergurgel'], lat: 46.8700, lon: 11.0270 },
  { name: 'Pitztaler Gletscher', keys: ['pitztal'], lat: 46.9280, lon: 10.8760 },
  { name: 'Kaunertaler Gletscher', keys: ['kaunertal'], lat: 46.8700, lon: 10.7150 },
  { name: 'Stubaier Gletscher', keys: ['stubai'], lat: 46.9850, lon: 11.1200 },
  { name: 'Ischgl', keys: ['ischgl'], lat: 47.0120, lon: 10.2930 },
  { name: 'St. Anton', keys: ['st. anton', 'st anton', 'arlberg'], lat: 47.1290, lon: 10.2680 },
  { name: 'Lech', keys: ['lech', 'rüfi'], lat: 47.2083, lon: 10.1417 },
  { name: 'Spullersee', keys: ['spullersee'], lat: 47.1500, lon: 10.0700 },
  { name: 'Hochfügen', keys: ['hochfügen', 'hochfugen'], lat: 47.2660, lon: 11.8430 },
  { name: 'Zillertal Arena', keys: ['zillertal arena'], lat: 47.2330, lon: 11.9800 },
  { name: 'Sellaronda', keys: ['sella', 'dolomiti superski'], lat: 46.5100, lon: 11.8100 },
  { name: 'Val Gardena', keys: ['val di gardena', 'gardena', 'dolomiti'], lat: 46.5560, lon: 11.7580 },

  // Ötztal Alps touring
  { name: 'Wildspitze', keys: ['wildspitze'], lat: 46.8853, lon: 10.8670 },
  { name: 'Breslauer Hütte', keys: ['breslauer'], lat: 46.8730, lon: 10.8780 },
  { name: 'Similaunhütte', keys: ['similaun hütte', 'similaunhütte'], lat: 46.7740, lon: 10.8650 },
  { name: 'Similaun', keys: ['similaun'], lat: 46.7650, lon: 10.8730 },

  // Around Innsbruck
  { name: 'Axamer Lizum', keys: ['lizum', 'axam', 'hoadl'], lat: 47.1945, lon: 11.3010 },
  { name: 'Birgitzköpfl', keys: ['birgitzköpfl', 'birgitsköpfle', 'brigitzköpfl', 'birgitz'], lat: 47.2040, lon: 11.3230 },
  { name: 'Götzens', keys: ['götzens'], lat: 47.2250, lon: 11.3250 },
  { name: 'Mutterer Alm', keys: ['mutter'], lat: 47.2100, lon: 11.3700 },
  { name: 'Rangger Köpfl', keys: ['rangger'], lat: 47.2220, lon: 11.2200 },
  { name: 'Kühtai', keys: ['kühtai', 'kuhtai'], lat: 47.2130, lon: 11.0250 },
  { name: 'Schlick 2000', keys: ['schlick'], lat: 47.1650, lon: 11.3300 },
  { name: 'Serlesbahnen Mieders', keys: ['serles'], lat: 47.1380, lon: 11.3810 },
  { name: 'Patscherkofel', keys: ['patscherkofel'], lat: 47.2090, lon: 11.4610 },
  { name: 'Glungezer', keys: ['glungezer'], lat: 47.2580, lon: 11.5320 },
  { name: 'Largoz', keys: ['largoz', 'largotz'], lat: 47.2370, lon: 11.5960 },
  { name: 'Nordkette', keys: ['nordkette'], lat: 47.3070, lon: 11.3800 },
  { name: 'Rosshütte Seefeld', keys: ['rosshütte', 'seefelder joch'], lat: 47.3420, lon: 11.2040 },
  { name: 'Seefeld', keys: ['seefeld'], lat: 47.3300, lon: 11.1880 },
  { name: 'Bergeralm', keys: ['bergeralm'], lat: 47.0750, lon: 11.4800 },
  { name: 'Nößlachjoch', keys: ['nösslach', 'nößlach'], lat: 47.0520, lon: 11.4900 },
  { name: 'Schmirntal', keys: ['schmirn'], lat: 47.0850, lon: 11.5700 },
  // Freizeitticket Tirol resorts not covered above (village/base, approximate)
  { name: 'Kappl', keys: ['kappl'], lat: 47.0610, lon: 10.3780 },
  { name: 'Silvretta Galtür', keys: ['galtür', 'galtur'], lat: 46.9680, lon: 10.1860 },
  { name: 'Elferbahnen Neustift', keys: ['elfer'], lat: 47.1070, lon: 11.3100 },
  { name: 'Hochkössen', keys: ['hochkössen', 'hochkossen'], lat: 47.6500, lon: 12.4050 },
  { name: 'Katzenkopf Leutasch', keys: ['katzenkopf', 'leutasch'], lat: 47.3660, lon: 11.1660 },
  { name: 'Kellerjoch', keys: ['kellerjoch'], lat: 47.3200, lon: 11.7400 },
  { name: 'Skilift Kolsassberg', keys: ['kolsass'], lat: 47.2800, lon: 11.6300 },
  { name: 'Kinderland Rinn', keys: ['kinderland rinn', 'archenstadl'], lat: 47.2500, lon: 11.5030 },
  { name: 'Skilift Trins', keys: ['trins'], lat: 47.0830, lon: 11.4150 },
  { name: 'Sonnenbahn Milders', keys: ['milders'], lat: 47.1030, lon: 11.2970 },
  { name: 'Sonnenberglift Gries', keys: ['gries im sellrain', 'sonnenberglift'], lat: 47.1960, lon: 11.1550 },
  { name: 'Burglift Stans', keys: ['burglift', 'stans'], lat: 47.3670, lon: 11.7170 },
  { name: 'Vögelsberg Wattens', keys: ['vögelsberg', 'vogelsberg'], lat: 47.2750, lon: 11.6000 },
  { name: 'Hüttegglift Weerberg', keys: ['weerberg', 'hüttegg'], lat: 47.2970, lon: 11.6650 },
  { name: 'Wildstättlift Wattenberg', keys: ['wattenberg', 'wildstätt'], lat: 47.2650, lon: 11.5950 },
];

function lookupPlace(location) {
  const s = String(location || '').toLowerCase();
  if (!s.trim()) return null;
  for (const p of PLACES) {
    if (p.keys.some((k) => s.includes(k))) return p;
  }
  return null;
}

module.exports = { lookupPlace, PLACES };
