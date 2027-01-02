import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, Search } from 'lucide-react';
import {
  filterPhoneCountries,
  getPhoneCountry,
  type PhoneCountry,
} from '../data/phoneCountries.ts';
import { CountryFlag } from './CountryFlag.tsx';

interface CountryFlagSelectProps {
  id: string;
  valueIso: string;
  onChange: (country: PhoneCountry) => void;
  searchPlaceholder: string;
  emptyLabel: string;
  required?: boolean;
  showDial?: boolean;
  compact?: boolean;
}

export const CountryFlagSelect: React.FC<CountryFlagSelectProps> = ({
  id,
  valueIso,
  onChange,
  searchPlaceholder,
  emptyLabel,
  required = false,
  showDial = false,
  compact = false,
}) => {
  const selected = getPhoneCountry(valueIso);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const rootRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  const matches = useMemo(() => filterPhoneCountries(query), [query]);

  useEffect(() => {
    if (!open) return;
    const onPointer = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', onPointer);
    document.addEventListener('keydown', onKey);
    window.setTimeout(() => searchRef.current?.focus(), 0);
    return () => {
      document.removeEventListener('mousedown', onPointer);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className={`relative ${compact ? 'w-[8.5rem] shrink-0' : 'w-full'}`}>
      <button
        id={id}
        type="button"
        aria-haspopup="listbox"
        aria-expanded={open}
        onClick={() => {
          setOpen((prev) => !prev);
          setQuery('');
        }}
        className="w-full h-full px-3 py-2 text-xs border border-black/15 bg-white outline-none focus:border-[#142B4E] inline-flex items-center justify-between gap-2 cursor-pointer"
      >
        <span className="inline-flex items-center gap-2 min-w-0">
          <CountryFlag iso2={selected.iso2} />
          <span className="truncate">
            {showDial ? `+${selected.dial}` : selected.name}
          </span>
        </span>
        <ChevronDown className="w-3.5 h-3.5 text-neutral-500 shrink-0" />
      </button>
      {required && (
        <input
          tabIndex={-1}
          required
          value={selected.iso2}
          readOnly
          className="sr-only"
          aria-hidden
        />
      )}
      {open && (
        <div className="absolute z-40 mt-1 w-[min(22rem,calc(100vw-2rem))] border border-black/15 bg-white shadow-lg">
          <label className="flex items-center gap-2 px-2.5 py-2 border-b border-black/10">
            <Search className="w-3.5 h-3.5 text-neutral-400" />
            <input
              ref={searchRef}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              className="w-full text-xs outline-none"
            />
          </label>
          <ul role="listbox" className="max-h-56 overflow-y-auto py-1">
            {matches.map((country) => {
              const active = country.iso2 === selected.iso2;
              return (
                <li key={country.iso2}>
                  <button
                    type="button"
                    role="option"
                    aria-selected={active}
                    onClick={() => {
                      onChange(country);
                      setOpen(false);
                      setQuery('');
                    }}
                    className={`w-full px-3 py-2 text-left text-xs inline-flex items-center gap-2 cursor-pointer ${
                      active ? 'bg-[#142B4E]/[0.06] text-[#142B4E]' : 'hover:bg-neutral-50'
                    }`}
                  >
                    <CountryFlag iso2={country.iso2} />
                    <span className="flex-1 truncate">{country.name}</span>
                    <span className="text-neutral-500">+{country.dial}</span>
                  </button>
                </li>
              );
            })}
            {matches.length === 0 && (
              <li className="px-3 py-3 text-xs text-neutral-500">{emptyLabel}</li>
            )}
          </ul>
        </div>
      )}
    </div>
  );
};
