import React from 'react';
import { CountryFlagSelect } from './CountryFlagSelect.tsx';
import { getPhoneCountry } from '../data/phoneCountries.ts';

interface PhoneCountryInputProps {
  id: string;
  countryIso: string;
  nationalNumber: string;
  onCountryChange: (iso2: string) => void;
  onNationalNumberChange: (value: string) => void;
  searchPlaceholder: string;
  emptyLabel: string;
  required?: boolean;
}

export const PhoneCountryInput: React.FC<PhoneCountryInputProps> = ({
  id,
  countryIso,
  nationalNumber,
  onCountryChange,
  onNationalNumberChange,
  searchPlaceholder,
  emptyLabel,
  required = false,
}) => {
  const country = getPhoneCountry(countryIso);
  return (
    <div className="flex items-stretch gap-2">
      <CountryFlagSelect
        id={`${id}-country`}
        valueIso={country.iso2}
        onChange={(next) => onCountryChange(next.iso2)}
        searchPlaceholder={searchPlaceholder}
        emptyLabel={emptyLabel}
        showDial
        compact
      />
      <input
        id={id}
        type="tel"
        required={required}
        inputMode="tel"
        autoComplete="tel-national"
        value={nationalNumber}
        onChange={(e) => onNationalNumberChange(e.target.value)}
        className="min-w-0 flex-1 px-3 py-2 text-xs border border-black/15 bg-white outline-none focus:border-[#142B4E]"
      />
    </div>
  );
};
