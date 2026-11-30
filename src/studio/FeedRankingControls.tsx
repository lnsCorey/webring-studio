import React, { useState } from 'react';
import { RotateCcw, Sliders, Sparkles } from 'lucide-react';
import {
  DEFAULT_FEED_RANKING,
  FEED_RANKING_PRESETS,
  FeedRankingConfig,
  FeedScoreBreakdown,
  formatScoreTooltip,
} from './feedRanking';

export interface FeedRankingControlsProps {
  config: FeedRankingConfig;
  onChange: (next: FeedRankingConfig) => void;
}

export const FeedRankingControls: React.FC<FeedRankingControlsProps> = ({ config, onChange }) => {
  const [drawerOpen, setDrawerOpen] = useState(false);

  const patch = (partial: Partial<FeedRankingConfig>) => {
    onChange({ ...config, ...partial });
  };

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <div
            className="inline-flex rounded-xl bg-slate-900 border border-slate-800 p-1 text-xs"
            role="group"
            aria-label="Feed ordering mode"
          >
            <button
              type="button"
              onClick={() => patch({ mode: 'chronological' })}
              aria-pressed={config.mode === 'chronological'}
              className={`px-3 py-1 rounded-lg font-medium transition ${
                config.mode === 'chronological'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              Chronological
            </button>
            <button
              type="button"
              onClick={() => patch({ mode: 'ranked' })}
              aria-pressed={config.mode === 'ranked'}
              className={`px-3 py-1 rounded-lg font-medium transition inline-flex items-center gap-1 ${
                config.mode === 'ranked'
                  ? 'bg-indigo-600 text-white'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="w-3 h-3" />
              Ranked (Local)
            </button>
          </div>

          {config.mode === 'ranked' && (
            <button
              type="button"
              onClick={() => setDrawerOpen((o) => !o)}
              className={`px-3 py-1.5 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 transition ${
                drawerOpen
                  ? 'bg-indigo-600/20 border-indigo-500/50 text-indigo-200'
                  : 'bg-slate-900 border-slate-800 text-slate-300 hover:border-slate-700'
              }`}
            >
              <Sliders className="w-3.5 h-3.5" />
              {drawerOpen ? 'Hide Ranking Sliders' : 'Tune My Feed'}
            </button>
          )}
        </div>

        {config.mode === 'ranked' && (
          <span className="text-[11px] text-slate-400">
            100% local gravity-decay ranking · hover any post&apos;s score chip to see why it&apos;s ranked there
          </span>
        )}
      </div>

      {config.mode === 'ranked' && drawerOpen && (
        <div className="rounded-2xl bg-slate-900 border border-slate-800 p-4 space-y-4 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="font-bold text-slate-100">Tune Your Local Feed Algorithm</h3>
              <p className="text-[11px] text-slate-400 mt-0.5">
                Computed entirely on your computer from your local SQLite feed — zero server tracking or hidden weights.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {Object.entries(FEED_RANKING_PRESETS).map(([key, preset]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => patch({ ...preset.config })}
                  className="px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-300 text-[11px] font-medium"
                >
                  {preset.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => onChange({ ...DEFAULT_FEED_RANKING, mode: 'ranked' })}
                className="px-2.5 py-1 rounded-lg bg-slate-950 hover:bg-slate-800 border border-slate-800 text-slate-400 hover:text-white text-[11px] inline-flex items-center gap-1"
                title="Reset weights to default"
              >
                <RotateCcw className="w-3 h-3" /> Reset
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
            <label className="space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Recency Gravity</span>
                <span className="font-mono text-indigo-300">{config.gravity.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min="0.5"
                max="3.0"
                step="0.1"
                value={config.gravity}
                onChange={(e) => patch({ gravity: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <span className="block text-[10px] text-slate-500">Higher = older posts decay faster</span>
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Close Friends Boost</span>
                <span className="font-mono text-indigo-300">+{config.closeFriendBoost.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min="0"
                max="10"
                step="0.5"
                value={config.closeFriendBoost}
                onChange={(e) => patch({ closeFriendBoost: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <span className="block text-[10px] text-slate-500">Friends marked close / family / favorite</span>
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Comments Weight</span>
                <span className="font-mono text-indigo-300">+{config.commentWeight.toFixed(1)}/ea</span>
              </div>
              <input
                type="range"
                min="0"
                max="5"
                step="0.5"
                value={config.commentWeight}
                onChange={(e) => patch({ commentWeight: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <span className="block text-[10px] text-slate-500">Boosts active conversations</span>
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Endorsements Weight</span>
                <span className="font-mono text-indigo-300">+{config.endorsementWeight.toFixed(1)}/ea</span>
              </div>
              <input
                type="range"
                min="0"
                max="5"
                step="0.5"
                value={config.endorsementWeight}
                onChange={(e) => patch({ endorsementWeight: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <span className="block text-[10px] text-slate-500">Likes &amp; shares from your ring</span>
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Interest / Tag Match</span>
                <span className="font-mono text-indigo-300">+{config.interestBoost.toFixed(1)}/tag</span>
              </div>
              <input
                type="range"
                min="0"
                max="5"
                step="0.5"
                value={config.interestBoost}
                onChange={(e) => patch({ interestBoost: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <span className="block text-[10px] text-slate-500">Matches your Profile interests</span>
            </label>

            <label className="space-y-1">
              <div className="flex justify-between text-slate-300">
                <span>Photo Albums Boost</span>
                <span className="font-mono text-indigo-300">+{config.albumBoost.toFixed(1)}</span>
              </div>
              <input
                type="range"
                min="0"
                max="5"
                step="0.5"
                value={config.albumBoost}
                onChange={(e) => patch({ albumBoost: Number(e.target.value) })}
                className="w-full accent-indigo-500"
              />
              <span className="block text-[10px] text-slate-500">Lifts visual album posts</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};

export const FeedScoreBadge: React.FC<{ breakdown: FeedScoreBreakdown; gravity: number }> = ({
  breakdown,
  gravity,
}) => (
  <span
    title={formatScoreTooltip(breakdown, gravity)}
    className="text-[10px] px-2 py-0.5 rounded-full bg-indigo-500/15 border border-indigo-500/30 text-indigo-300 font-mono cursor-help"
  >
    ⚡ {breakdown.score.toFixed(2)}
  </span>
);
