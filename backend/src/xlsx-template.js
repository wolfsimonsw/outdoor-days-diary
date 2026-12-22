// Builds an empty ski log workbook (the "Ski Season Stats" format) that the Excel import reads
// back: one sheet named "YYYY-YYYY Ski Season", a totals block (formulas, so
// the import preview can check the counts), a "Ski Resort Days" and a
// "Ski Tours" section with the header names excel-import.js looks for.
// Input help: When accepts only dates inside the season (Numbers on iOS and
// Google Sheets show a date picker for it; desktop Excel has none), Where
// (resorts) offers the FTT resorts, Squad the user's saved crew, FTT "X"
// (dropdowns that still allow typing something else); Avy only takes 1–5.
// The lists live on a hidden sheet "Listen"/"Lists" (no year in its name,
// so the import ignores it).
// Written by hand (zip + XML) like the reader, so there is no dependency.
const zlib = require('zlib');

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** files: [{name, data: string|Buffer}] -> zip Buffer (deflate) */
function makeZip(files) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(f.data, 'utf8');
    const comp = zlib.deflateRawSync(raw);
    const crc = crc32(raw);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // utf-8 names
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0x21, 12); // date 1980-01-01
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(comp.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, comp);

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(8, 10);
    central.writeUInt16LE(0, 12);
    central.writeUInt16LE(0x21, 14);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(comp.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(name.length, 28);
    central.writeUInt32LE(offset, 42);
    centrals.push(central, name);
    offset += 30 + name.length + comp.length;
  }
  const cdSize = centrals.reduce((s, b) => s + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(cdSize, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, ...centrals, end]);
}

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const colName = (c) => String.fromCharCode(65 + c); // A–Z is enough here

// Styles: 0 default, 1 bold, 2 date dd.mm.yyyy, 3 section title (bold, larger), 4 muted hint
const stylesXml = (dateFormat) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="${dateFormat}"/></numFmts>
<fonts count="4"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="14"/><name val="Calibri"/></font><font><i/><sz val="10"/><color rgb="FF777777"/><name val="Calibri"/></font></fonts>
<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>
<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="5"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/><xf numFmtId="0" fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`;

const RESORT_COLS = ['When', 'Where', 'Conditions', 'Squad', 'Weather', 'FTT', 'Ticket price'];
const TOUR_COLS = ['When', 'Where', 'Conditions', 'Squad', 'Weather', 'Avy', 'Vertical'];
const RESORT_ROWS = 60;
const TOUR_ROWS = 50;

const AVY_LEVELS = ['1', '2', '3', '4', '5']; // avalanche danger scale

// Texts of the template in the app's two languages (?lang=de|en). Column
// headers stay English in both: the importer finds columns by them.
const TEXT = {
  de: {
    listSheet: 'Listen',
    dateFormat: 'dd.mm.yyyy',
    date: (y) => `26.11.${y}`,
    range: (y) => `01.08.${y} und 31.07.${y + 1}`,
    hint: 'Ski-Log – Vorlage. Pro Saison ein Blatt, Blattname mit Jahreszahlen (z. B. „2027-2028 Ski Season“): Blatt duplizieren und umbenennen. Datum als Datum eingeben (26.11.2026). Avy = Lawinenwarnstufe 1–5, FTT = X für Freizeitticket, Vertical = Höhenmeter.',
    dateErrTitle: 'Datum außerhalb der Saison',
    dateErr: (r) => `Bitte ein Datum zwischen ${r} eingeben.`,
    dateTitle: 'Datum',
    datePrompt: (d) => `z. B. ${d}`,
    resortTitle: 'Skigebiet',
    resortPrompt: 'FTT-Skigebiet auswählen oder einen anderen Ort eintippen',
    crewTitle: 'Crew',
    crewPrompt: 'Aus deiner Crew wählen – mehrere Namen mit Komma eintippen',
    avyTitle: 'Lawinenwarnstufe',
    avyErr: 'Nur Stufe 1 bis 5.',
    avyPrompt: 'Stufe 1–5',
  },
  en: {
    listSheet: 'Lists',
    dateFormat: 'd mmm yyyy',
    date: (y) => `26 Nov ${y}`,
    range: (y) => `1 Aug ${y} and 31 Jul ${y + 1}`,
    hint: 'Ski log – template. One sheet per season, named with its years (e.g. "2027-2028 Ski Season"): duplicate this sheet and rename it. Enter dates as dates (26 Nov 2026). Avy = avalanche danger level 1–5, FTT = X for the Freizeitticket Tirol season pass, Vertical = vertical metres.',
    dateErrTitle: 'Date outside the season',
    dateErr: (r) => `Please enter a date between ${r}.`,
    dateTitle: 'Date',
    datePrompt: (d) => `e.g. ${d}`,
    resortTitle: 'Ski area',
    resortPrompt: 'Pick an FTT ski area or type another place',
    crewTitle: 'Crew',
    crewPrompt: 'Pick from your crew – type several names separated by commas',
    avyTitle: 'Avalanche danger level',
    avyErr: 'Levels 1 to 5 only.',
    avyPrompt: 'Level 1–5',
  },
};
// Excel's serial day number (1899-12-30 = 0).
const serial = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / 86400000;

function seasonSheetXml(startYear, lists, T) {
  const rows = new Map(); // row number -> cell xml[]
  const put = (r, c, xml) => (rows.get(r) || rows.set(r, []).get(r)).push(xml);
  const text = (r, c, s, style = 0) => put(r, c, `<c r="${colName(c)}${r}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${esc(s)}</t></is></c>`);
  const formula = (r, c, f) => put(r, c, `<c r="${colName(c)}${r}"><f>${esc(f)}</f></c>`);
  const styled = (r, c, style) => put(r, c, `<c r="${colName(c)}${r}" s="${style}"/>`);

  text(1, 0, T.hint, 4);

  const resortTitle = 6;
  const resortHead = resortTitle + 1;
  const resortFirst = resortHead + 1;
  const resortLast = resortFirst + RESORT_ROWS - 1;
  const tourTitle = resortLast + 2;
  const tourHead = tourTitle + 1;
  const tourFirst = tourHead + 1;
  const tourLast = tourFirst + TOUR_ROWS - 1;

  ['Total Days', 'Total Vert', 'Resort', 'Ski Tours'].forEach((h, c) => text(3, c, h, 1));
  formula(4, 0, 'C4+D4');
  formula(4, 1, `SUM(G${tourFirst}:G${tourLast})`);
  formula(4, 2, `COUNTA(B${resortFirst}:B${resortLast})`);
  formula(4, 3, `COUNTA(B${tourFirst}:B${tourLast})`);

  text(resortTitle, 0, 'Ski Resort Days', 3);
  RESORT_COLS.forEach((h, c) => text(resortHead, c, h, 1));
  for (let r = resortFirst; r <= resortLast; r++) styled(r, 0, 2);
  text(tourTitle, 0, 'Ski Tours', 3);
  TOUR_COLS.forEach((h, c) => text(tourHead, c, h, 1));
  for (let r = tourFirst; r <= tourLast; r++) styled(r, 0, 2);

  // Data validations (input help). showErrorMessage="0" = a suggestion list,
  // other values can still be typed; the date range is enforced.
  const dv = [];
  const from = serial(startYear, 8, 1);
  const to = serial(startYear + 1, 7, 31);
  dv.push(`<dataValidation type="date" operator="between" allowBlank="1" showInputMessage="1" showErrorMessage="1" errorTitle="${esc(T.dateErrTitle)}" error="${esc(T.dateErr(T.range(startYear)))}" promptTitle="${esc(T.dateTitle)}" prompt="${esc(T.datePrompt(T.date(startYear)))}" sqref="A${resortFirst}:A${resortLast} A${tourFirst}:A${tourLast}"><formula1>${from}</formula1><formula2>${to}</formula2></dataValidation>`);
  if (lists.resorts) dv.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="0" showInputMessage="1" promptTitle="${esc(T.resortTitle)}" prompt="${esc(T.resortPrompt)}" sqref="B${resortFirst}:B${resortLast}"><formula1>${lists.resorts}</formula1></dataValidation>`);
  if (lists.crew) dv.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="0" showInputMessage="1" promptTitle="${esc(T.crewTitle)}" prompt="${esc(T.crewPrompt)}" sqref="D${resortFirst}:D${resortLast} D${tourFirst}:D${tourLast}"><formula1>${lists.crew}</formula1></dataValidation>`);
  dv.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="0" sqref="F${resortFirst}:F${resortLast}"><formula1>"X"</formula1></dataValidation>`);
  dv.push(`<dataValidation type="list" allowBlank="1" showErrorMessage="1" errorTitle="${esc(T.avyTitle)}" error="${esc(T.avyErr)}" showInputMessage="1" promptTitle="${esc(T.avyTitle)}" prompt="${esc(T.avyPrompt)}" sqref="F${tourFirst}:F${tourLast}"><formula1>"${AVY_LEVELS.join(',')}"</formula1></dataValidation>`);

  const body = [...rows.keys()].sort((a, b) => a - b)
    .map((r) => `<row r="${r}">${rows.get(r).join('')}</row>`).join('');
  const widths = [12, 26, 22, 22, 16, 10, 12];
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<sheetViews><sheetView workbookViewId="0"/></sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('')}</cols>
<sheetData>${body}</sheetData>
<dataValidations count="${dv.length}">${dv.join('')}</dataValidations>
</worksheet>`;
}

/** Hidden sheet holding the dropdown lists, one per column. */
function listSheetXml(columns) {
  const max = Math.max(1, ...columns.map((c) => c.length));
  let body = '';
  for (let r = 1; r <= max; r++) {
    const cells = columns.map((col, c) => (col[r - 1] === undefined ? '' : `<c r="${colName(c)}${r}" t="inlineStr"><is><t>${esc(col[r - 1])}</t></is></c>`)).join('');
    if (cells) body += `<row r="${r}">${cells}</row>`;
  }
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

/**
 * startYear 2026 -> workbook with the sheet "2026-2027 Ski Season".
 * opts.resorts / opts.crew: names for the Where and Squad dropdowns;
 * opts.lang: 'de' (default) or 'en' for the hint, prompts and date format.
 */
function buildTemplate(startYear, { resorts = [], crew = [], lang = 'de' } = {}) {
  const T = TEXT[lang] || TEXT.de;
  const sheetName = `${startYear}-${startYear + 1} Ski Season`;
  const listCols = [resorts, crew];
  const lists = {
    resorts: resorts.length ? `${T.listSheet}!$A$1:$A$${resorts.length}` : null,
    crew: crew.length ? `${T.listSheet}!$B$1:$B$${crew.length}` : null,
  };
  return makeZip([
    { name: '[Content_Types].xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="${esc(sheetName)}" sheetId="1" r:id="rId1"/><sheet name="${T.listSheet}" sheetId="2" state="hidden" r:id="rId3"/></sheets><calcPr calcId="191029" fullCalcOnLoad="1"/></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: stylesXml(T.dateFormat) },
    { name: 'xl/worksheets/sheet1.xml', data: seasonSheetXml(startYear, lists, T) },
    { name: 'xl/worksheets/sheet2.xml', data: listSheetXml(listCols) },
  ]);
}

module.exports = { buildTemplate, makeZip, crc32, RESORT_COLS, TOUR_COLS };
