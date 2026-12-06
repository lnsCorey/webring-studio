import React, { useState } from 'react';
import { AlertTriangle, Compass, Globe, ShieldAlert, ShieldCheck, X } from 'lucide-react';
import {
  getTrustModel,
  SYNDICATION_TRUST_DISCLOSURE,
  TrustLevel,
} from '../shared/trust';

const TONE_CLASSES: Record<
  'emerald' | 'sky' | 'amber' | 'rose',
  { pill: string; popoverBorder: string; heading: string }
> = {
  emerald: {
    pill: 'bg-emerald-500/20 border-emerald-400/40 text-emerald-300 hover:bg-emerald-500/30',
    popoverBorder: 'border-emerald-500/40',
    heading: 'text-emerald-300',
  },
  sky: {
    pill: 'bg-sky-500/15 border-sky-400/35 text-sky-300 hover:bg-sky-500/25',
    popoverBorder: 'border-sky-500/40',
    heading: 'text-sky-300',
  },
  amber: {
    pill: 'bg-amber-500/10 border-amber-400/45 text-amber-300 hover:bg-amber-500/20',
    popoverBorder: 'border-amber-500/45',
    heading: 'text-amber-300',
  },
  rose: {
    pill: 'bg-rose-500/15 border-rose-400/40 text-rose-300 hover:bg-rose-500/25',
    popoverBorder: 'border-rose-500/40',
    heading: 'text-rose-300',
  },
};

function TrustIcon({
  icon,
  className = 'w-3 h-3 shrink-0',
}: {
  icon: 'seal' | 'compass' | 'globe' | 'alert';
  className?: string;
}) {
  if (icon === 'seal') {
    // Solid Cryptographic Seal (filled emerald look)
    return <ShieldCheck className={`${className} fill-emerald-500/30`} aria-hidden />;
  }
  if (icon === 'globe') {
    // Hollow Globe Badge (amber outline)
    return <Globe className={className} strokeWidth={1.75} aria-hidden />;
  }
  if (icon === 'compass') {
    return <Compass className={className} aria-hidden />;
  }
  return <ShieldAlert className={className} aria-hidden />;
}

/**
 * Cryptographic Trust Badge (Phase 1 / Epic 3).
 *
 * Visually distinguishes mathematically verified Ed25519 TOFU content
 * (Solid Cryptographic Seal) from Webring Hub hints and external honor-system
 * bridges (Hollow Globe Badge). Clicking opens a concise trust-boundary popover.
 */
export const TrustBadge: React.FC<{
  level: TrustLevel;
  compact?: boolean;
  actionLabel?: string;
  onAction?: () => void;
  className?: string;
}> = ({ level, compact = false, actionLabel, onAction, className = '' }) => {
  const [open, setOpen] = useState(false);
  const model = getTrustModel(level);
  const tone = TONE_CLASSES[model.tone];

  return (
    <span className={`relative inline-flex items-center ${className}`}>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setOpen((v) => !v);
        }}
        title={model.tooltip}
        aria-expanded={open}
        aria-label={`${model.label}: ${model.tooltip}`}
        className={`inline-flex items-center gap-1 rounded-full border font-mono transition cursor-pointer ${
          compact ? 'text-[10px] px-2 py-0.5' : 'text-[11px] px-2.5 py-0.5 font-semibold'
        } ${tone.pill}`}
      >
        <TrustIcon icon={model.icon} className={compact ? 'w-3 h-3 shrink-0' : 'w-3.5 h-3.5 shrink-0'} />
        <span>{compact ? model.shortLabel : model.label}</span>
      </button>

      {open && (
        <div
          role="dialog"
          aria-label={model.label}
          onClick={(e) => e.stopPropagation()}
          className={`absolute left-0 top-full mt-1.5 z-40 w-72 p-3 rounded-xl bg-slate-950 border ${tone.popoverBorder} shadow-2xl text-left space-y-2`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className={`flex items-center gap-1.5 text-xs font-bold ${tone.heading}`}>
              <TrustIcon icon={model.icon} className="w-3.5 h-3.5 shrink-0" />
              <span>{model.label}</span>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              className="text-slate-500 hover:text-slate-200 p-0.5 rounded"
              aria-label="Close trust details"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <p className="text-[11px] text-slate-300 leading-relaxed">{model.tooltip}</p>
          <p className="text-[11px] text-slate-400 leading-relaxed">{model.summary}</p>
          {actionLabel && onAction && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                onAction();
              }}
              className="w-full mt-1 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-white transition"
            >
              {actionLabel}
            </button>
          )}
        </div>
      )}
    </span>
  );
};

/**
 * Contextual Trust Boundary Disclosure Banner for ActivityPub / Bluesky syndication.
 */
export const BridgeTrustDisclosureBanner: React.FC<{
  network?: 'activitypub' | 'bluesky' | 'both';
  compact?: boolean;
  className?: string;
}> = ({ network = 'both', compact = false, className = '' }) => {
  const body =
    network === 'activitypub'
      ? SYNDICATION_TRUST_DISCLOSURE.activitypubNotice
      : network === 'bluesky'
        ? SYNDICATION_TRUST_DISCLOSURE.blueskyNotice
        : SYNDICATION_TRUST_DISCLOSURE.shortNotice;

  if (compact) {
    return (
      <div
        role="note"
        className={`flex items-start gap-2 px-3 py-2 rounded-xl bg-amber-500/10 border border-amber-500/30 text-[11px] text-amber-200/95 leading-relaxed ${className}`}
      >
        <AlertTriangle className="w-3.5 h-3.5 text-amber-400 shrink-0 mt-0.5" aria-hidden />
        <span>{body}</span>
      </div>
    );
  }

  return (
    <div
      role="note"
      className={`p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-1.5 ${className}`}
    >
      <div className="flex items-center gap-2 text-xs font-bold text-amber-300">
        <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" aria-hidden />
        <span>{SYNDICATION_TRUST_DISCLOSURE.title}</span>
      </div>
      <p className="text-xs text-amber-100/90 leading-relaxed">{body}</p>
    </div>
  );
};
