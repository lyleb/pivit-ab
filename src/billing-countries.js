// ISO 3166-1 alpha-2 names for the billing country field. GB is listed first
// in optionsForSelect so the common case is at the top of the control.

const COUNTRIES = {
  GB: 'United Kingdom',
  IE: 'Ireland',
  FR: 'France',
  DE: 'Germany',
  NL: 'Netherlands',
  BE: 'Belgium',
  LU: 'Luxembourg',
  ES: 'Spain',
  PT: 'Portugal',
  IT: 'Italy',
  AT: 'Austria',
  DK: 'Denmark',
  SE: 'Sweden',
  NO: 'Norway',
  FI: 'Finland',
  IS: 'Iceland',
  CH: 'Switzerland',
  PL: 'Poland',
  CZ: 'Czechia',
  SK: 'Slovakia',
  HU: 'Hungary',
  RO: 'Romania',
  BG: 'Bulgaria',
  GR: 'Greece',
  CY: 'Cyprus',
  MT: 'Malta',
  EE: 'Estonia',
  LV: 'Latvia',
  LT: 'Lithuania',
  SI: 'Slovenia',
  HR: 'Croatia',
  US: 'United States',
  CA: 'Canada',
  AU: 'Australia',
  NZ: 'New Zealand',
  JP: 'Japan',
  SG: 'Singapore',
  HK: 'Hong Kong',
  IN: 'India',
  AE: 'United Arab Emirates',
  ZA: 'South Africa',
};

function normaliseCountry(value) {
  const code = String(value || '').trim().toUpperCase();
  if (!COUNTRIES[code]) return '';
  return code;
}

function countryName(code) {
  return COUNTRIES[normaliseCountry(code)] || '';
}

function countryOptions() {
  const rest = Object.keys(COUNTRIES)
    .filter((code) => code !== 'GB')
    .sort((a, b) => COUNTRIES[a].localeCompare(COUNTRIES[b], 'en-GB'));
  return ['GB'].concat(rest).map((code) => ({ code, name: COUNTRIES[code] }));
}

module.exports = {
  COUNTRIES,
  normaliseCountry,
  countryName,
  countryOptions,
};
