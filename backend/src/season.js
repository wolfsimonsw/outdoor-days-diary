// A ski season runs from August 1st to July 31st and is written "2025/26".

function seasonOf(dateStr) {
  const m = /^(\d{4})-(\d{2})/.exec(dateStr || '');
  if (!m) return null;
  const y = Number(m[1]);
  const start = Number(m[2]) >= 8 ? y : y - 1;
  return seasonLabel(start);
}

function seasonLabel(startYear) {
  return `${startYear}/${String((startYear + 1) % 100).padStart(2, '0')}`;
}

function seasonStartYear(label) {
  const m = /^(\d{4})\/\d{2}$/.exec(label || '');
  return m ? Number(m[1]) : null;
}

/** Year a given month falls in, within the season starting in startYear. */
function yearInSeason(startYear, month) {
  return month >= 8 ? startYear : startYear + 1;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

module.exports = { seasonOf, seasonLabel, seasonStartYear, yearInSeason, pad };
