import React, { useState } from 'react';
import { flagEmoji, flagImageUrl } from '../data/phoneCountries.ts';

export const CountryFlag: React.FC<{ iso2: string; className?: string }> = ({ iso2, className }) => {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <span className={`inline-flex items-center justify-center text-base leading-none ${className || ''}`} aria-hidden>
        {flagEmoji(iso2)}
      </span>
    );
  }
  return (
    <img
      src={flagImageUrl(iso2)}
      alt=""
      width={20}
      height={15}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
      className={`inline-block h-[15px] w-5 object-cover rounded-[2px] border border-black/10 ${className || ''}`}
    />
  );
};
