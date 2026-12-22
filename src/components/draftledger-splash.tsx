"use client";

import { useEffect, useState } from "react";

export default function DraftLedgerSplash() {
  const [visible, setVisible] = useState(true);

  useEffect(() => {
    const timer = window.setTimeout(() => setVisible(false), 5000);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div className="draftledger-splash" role="status" aria-label="DraftLedger loading">
      <div className="splash-mark-stage" aria-hidden="true">
        <svg className="splash-geometry" viewBox="0 0 240 160" fill="none">
          <g className="splash-lines" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path className="splash-line splash-line-a" d="M38 96 L88 40" />
            <path className="splash-line splash-line-b" d="M88 40 L132 83" />
            <path className="splash-line splash-line-c" d="M132 83 L176 38 L208 76" />
            <path className="splash-line splash-line-d" d="M176 38 L126 90 L176 140 L218 94" />
            <path className="splash-line splash-line-e" d="M126 90 L78 140 L30 92 L78 44" />
          </g>
          <g className="splash-final-mark" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round">
            <path d="M120 54 L156 80 L120 106 L84 80 Z" fill="none" />
            <path d="M120 66 L139 80 L120 94 L101 80 Z" fill="currentColor" strokeWidth="1.5" />
          </g>
        </svg>
      </div>
      <div className="splash-wordmark" aria-hidden="true">
        <svg viewBox="0 0 28 28" className="splash-brand-icon" fill="none">
          <path d="M14 2.5 25.5 14 14 25.5 2.5 14Z" stroke="currentColor" strokeWidth="2.4" />
          <path d="M14 8 20 14 14 20 8 14Z" fill="currentColor" />
        </svg>
        <span>DRAFTLEDGER<span className="splash-brand-dot">.</span></span>
      </div>
    </div>
  );
}
