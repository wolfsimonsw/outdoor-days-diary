// Turns what devices and services call an activity into one of our
// sport/type pairs (public/app/sports.js). One ordered rule list serves:
// - FIT files (Garmin, Suunto, Coros, Wahoo …): "<sport> <sub_sport>" from
//   the FIT profile, e.g. "cross_country_skiing skate_skiing";
// - Strava sport types, as the API spells them ("EMountainBikeRide") or as
//   the export writes them ("E-Mountain Bike Ride"), English or German;
// - free text such as a track's name.
// The first rule that matches wins, so specific rules come first.

const RULES = [
  // flying
  [/speed ?(fly|flying|riding)|speedflying|speedriding/, 'paragliding', 'speedfly'],
  [/paramotor|\bppg\b|motorschirm/, 'paragliding', 'paramotor'],
  [/hang ?glid|drachenflie/, 'paragliding', 'hanggliding'],
  [/sky ?div|wingsuit|fallschirm|fly canopy|jumpmaster/, 'paragliding', 'skydive'],
  [/ski ?(tour(en)?)? ?(&|and|\+|n|und)? ?fly|skitour.{0,12}(fly|flieg|flug|gleitschirm|paraglid)|\bs&f\b/, 'paragliding', 'skifly'],
  [/hike ?(&|and|\+|n)? ?fly|\bh&f\b/, 'paragliding', 'hikefly'],
  [/paraglid|gleitschirm|fly paraglide|\bflying\b|\bglider\b/, 'paragliding', 'flight'],

  // water first: "water ski" is not skiing
  [/stand ?up ?padd|\bsup\b|paddleboard/, 'water', 'sup'],
  [/kite ?surf|kite ?board|\bkiten/, 'water', 'kitesurf'],
  [/wing ?foil|wing ?surf/, 'water', 'wingfoil'],
  [/wind ?surf/, 'water', 'windsurf'],
  [/wake ?board|wake ?surf|water ?ski|wasserski|water tubing/, 'water', 'wakeboard'],
  [/body ?board|body ?surf/, 'surfing', 'bodyboard'],
  [/river ?surf|fluss ?surf|flusswelle|eisbach/, 'surfing', 'river'],
  [/wave ?pool|surf ?park|wellenbecken|wellenbad/, 'surfing', 'wavepool'],
  [/\bfoil|e ?foil|pump ?foil/, 'surfing', 'foil'],
  [/\bsurf(s|ing|en)?\b|wellenreit/, 'surfing', 'surf'],
  [/pack ?raft/, 'water', 'packraft'],
  [/raft|whitewater|wildwasser|canyoning/, 'water', 'whitewater'],
  [/kayak|kajak/, 'water', 'kayak'],
  [/canoe|\bkanu|paddling|\bpaddeln/, 'water', 'canoe'],
  [/indoor ?row|virtual ?row|rudergerät|rowing machine/, 'fitness', 'indoor_row'],
  [/rowing|\brudern/, 'water', 'rowing'],
  [/\bsail|\bsegeln|\bsegel/, 'water', 'sail'],
  [/apnea|apnoe|free ?div|freitauch/, 'diving', 'freedive'],
  [/snorkel|schnorchel/, 'diving', 'snorkel'],
  [/\bdiv(e|ing)\b|tauchen|scuba|rebreather/, 'diving', 'scuba'],
  [/lap swim|pool|schwimmbad|hallenbad|bahnen schwimm/, 'water', 'pool'],
  [/swim|schwimm|open water/, 'water', 'swim'],

  // skiing
  [/splitboard|snowboard\w* backcountry|backcountry snowboard/, 'ski', 'splitboard'],
  [/roller ?ski|rollski/, 'ski', 'rollerski'],
  [/skate ?ski|skating ?ski|skiing skate|langlauf ?skat|skating ?langlauf/, 'ski', 'skate'],
  [/backcountry ?ski|skiing backcountry|ski ?tour|skitour|skimo|randonn|alpine touring|skibergsteig|tourenski/, 'ski', 'tour'],
  [/nordic ?ski|cross ?country ?ski|langlauf|\bxc ?ski/, 'ski', 'nordic'],
  [/snowboard/, 'ski', 'snowboard'],
  [/alpine ?ski|downhill ?ski|alpinski|\bski(ing|en|fahren)?\b|skifahr|\bpiste/, 'ski', 'resort'],

  // on foot
  [/snowshoe|schneeschuh/, 'hiking', 'snowshoe'],
  [/via ?ferrata|klettersteig/, 'hiking', 'via_ferrata'],
  [/mountaineer|alpinism|hochtour|expedition|bergsteig/, 'hiking', 'mountaineering'],
  [/treadmill|indoor ?(run|walk)|running (indoor|virtual)|virtual ?run|laufband|virtueller lauf/, 'fitness', 'treadmill'],
  [/trail ?run|traillauf|running trail|sky ?run|\bultra\b/, 'running', 'trail'],
  [/running track|track run|bahnlauf/, 'running', 'track'],
  [/wheelchair|rollstuhl/, 'other', 'wheelchair'],
  [/triathlon|duathlon|swim ?run|adventure race|multisport|brick/, 'other', 'multisport'],
  [/\brun\b|\bruns\b|running|\blauf|jogg/, 'running', 'road'],
  [/\bhik|wander|rucking|geocach|trekking/, 'hiking', 'hike'],
  [/\bwalk|spazier|\bgehen\b/, 'hiking', 'walk'],

  // motors before cycling: "motorcycling" is not a bike ride
  [/motor|\batv\b|\bquad|snowmobil|skidoo|motocross|driving|boating|rally|overland/, 'other', 'motor'],

  // cycling
  [/virtual ?ride|indoor ?cycl|cycling (indoor|virtual)|\bspin|e bike fitness|virtuelle radfahrt|\brolle\b|zwift|ergometer/, 'fitness', 'indoor_bike'],
  [/bike ?packing|bikepack|bike ?touring|radreise/, 'bike', 'bikepacking'],
  [/e ?mountain ?bike|e ?mtb|e bike mountain|e bike enduro|e biking mountain|emtb/, 'bike', 'emtb'],
  [/\be ?bik|ebik|pedelec/, 'bike', 'ebike'],
  [/bike ?park|(cycl|bik|mtb|ride|rad)\w* (downhill|enduro)|(downhill|enduro) (cycl|bik|mtb|ride)/, 'bike', 'downhill'],
  [/cyclo ?cross|\bcx\b|querfeldein/, 'bike', 'cyclocross'],
  [/gravel/, 'bike', 'gravel'],
  [/mountain ?bik|mountainbike|\bmtb\b|cycling mountain/, 'bike', 'mtb'],
  [/hand ?cycl|hand ?bike/, 'bike', 'handcycle'],
  [/(commut|pendel)/, 'bike', 'commute'],
  [/cycl|\bbik|\bride\b|radfahr|\brad\b|velomobil|recumbent|\bbmx|fahrrad|radtour|rennrad/, 'bike', 'road'],

  // climbing (stairs are not)
  [/floor climb|stair|treppe/, 'fitness', 'cardio'],
  [/indoor ?climb|climbing indoor|kletterhalle|climbing gym/, 'climbing', 'indoor'],
  [/boulder/, 'climbing', 'boulder'],
  [/ice ?climb|eisklettern|eisfall/, 'climbing', 'ice'],
  [/trad ?climb|\btrad\b/, 'climbing', 'trad'],
  [/alpine ?climb|alpinklettern|mehrseillän|multi ?pitch/, 'climbing', 'alpine'],
  [/climb|kletter/, 'climbing', 'sport'],

  // fitness
  [/elliptical|crosstrainer|cardio|jump ?rope|seilspring/, 'fitness', 'cardio'],
  [/yoga|pilates|stretch|flexibility|mobility|meditation|breathing|physical ?therapy|physio|dehnen/, 'fitness', 'yoga'],
  [/hiit|crossfit|interval|tabata|amrap|emom|boot ?camp|boxing|boxen|martial|kampfsport|\bmma\b|obstacle|hybrid ?racing|hyrox/, 'fitness', 'hiit'],
  [/weight|strength|kraft|\bgym\b|tactical/, 'fitness', 'strength'],
  [/dance|tanz|zumba/, 'fitness', 'dance'],

  // the rest
  [/ice ?skat|eislauf|schlittschuh/, 'other', 'ice_skate'],
  [/inline|roller ?skat|skateboard|skaten|rollschuh/, 'other', 'skate'],
  [/sled|rodel|schlitten|winter sport|wintersport/, 'other', 'sled'],
  [/horse|reiten|equestrian/, 'other', 'horse'],
  [/golf/, 'other', 'golf'],
  [/tennis|badminton|squash|padel|pickleball|racquet|racket/, 'other', 'racket'],
  [/soccer|football|fußball|fussball|basketball|volleyball|hockey|rugby|cricket|baseball|lacrosse|handball|ultimate|team sport/, 'other', 'team'],
  [/hunt|jagd|\bjagen|fishing|angeln/, 'other', 'hunt_fish'],
  [/workout|training|exercise|warm ?up|fitness/, 'fitness', 'workout'],
];

/** "EMountainBikeRide" / "E-Mountain Bike Ride" / "e_bike_mountain" -> " e mountain bike ride " */
function normalize(label) {
  return ` ${String(label || '')
    .replace(/([a-zäöü])([A-ZÄÖÜ])/g, '$1 $2')
    .toLowerCase()
    .replace(/[\s_\-/,.()]+/g, ' ')
    .trim()} `;
}

/** sport/type for a label, or null when nothing matches. */
function mapLabel(label) {
  const l = normalize(label);
  if (!l.trim()) return null;
  for (const [re, sport, type] of RULES) if (re.test(l)) return { sport, type };
  return null;
}

module.exports = { mapLabel, normalize, RULES };
