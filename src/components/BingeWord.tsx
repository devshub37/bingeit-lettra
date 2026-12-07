import React from 'react';

interface BingeWordProps {
  children?: string;
}

export const BingeWord: React.FC<BingeWordProps> = ({ children = 'binge' }) => {
  const raw = String(children || 'binge');
  const includeIt = /^bingeit$/i.test(raw.trim());

  return (
    <span className={`binge-inline${includeIt ? ' binge-inline--full' : ''}`}>
      <span className="sr-only">{raw}</span>
      <img
        src="/brand/binge-left.png"
        alt=""
        aria-hidden="true"
        className="binge-inline-img binge-inline-left"
        decoding="async"
      />
      {includeIt && (
        <img
          src="/brand/it-right.png"
          alt=""
          aria-hidden="true"
          className="binge-inline-img binge-inline-right"
          decoding="async"
        />
      )}
    </span>
  );
};
