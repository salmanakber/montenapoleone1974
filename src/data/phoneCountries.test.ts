import test from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultCountryIsoForRegion,
  filterPhoneCountries,
  flagEmoji,
  formatInternationalPhone,
  getPhoneCountry,
  PHONE_COUNTRIES,
} from './phoneCountries.ts';

test('region defaults pick Norway, Italy, Vietnam, and United States flags', () => {
  assert.equal(defaultCountryIsoForRegion('no'), 'NO');
  assert.equal(defaultCountryIsoForRegion('it'), 'IT');
  assert.equal(defaultCountryIsoForRegion('vn'), 'VN');
  assert.equal(defaultCountryIsoForRegion('en'), 'US');
  assert.equal(getPhoneCountry('NO').dial, '47');
  assert.equal(flagEmoji('NO').length > 0, true);
  assert.equal(PHONE_COUNTRIES.length > 180, true);
  assert.deepEqual(
    [...PHONE_COUNTRIES].map((country) => country.name),
    [...PHONE_COUNTRIES].map((country) => country.name).sort((a, b) => a.localeCompare(b))
  );
});

test('phone numbers keep the selected country dial code', () => {
  assert.equal(formatInternationalPhone('NO', '912 45 880'), '+47 91245880');
  assert.equal(formatInternationalPhone('IT', '3331234567'), '+39 3331234567');
  assert.equal(filterPhoneCountries('viet')[0]?.iso2, 'VN');
});
