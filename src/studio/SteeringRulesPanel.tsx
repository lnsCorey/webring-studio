import React, { useState } from 'react';
import { Bot, Check, Pencil, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  STEERING_CATEGORIES,
  STEERING_CATEGORY_LABELS,
  SteeringCategory,
  SteeringRuleRecord,
} from '../shared/annotations';

export interface SteeringRulesPanelProps {
  rules: SteeringRuleRecord[];
  onCreate: (input: {
    category: SteeringCategory;
    ruleSummary: string;
    ruleDetails: string;
    tags?: string[];
  }) => Promise<void>;
  onUpdate: (
    id: string,
    patch: {
      category?: SteeringCategory;
      ruleSummary?: string;
      ruleDetails?: string;
      isActive?: boolean;
    }
  ) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
}

/**
 * Persona Steering Rules Manager (Phase 2 / Epic 2).
 *
 * Lets the human operator inspect, toggle (`is_active`), add, edit, or delete
 * persisted agent alignment heuristics stored in this persona's local SQLite DB.
 */
export const SteeringRulesPanel: React.FC<SteeringRulesPanelProps> = ({
  rules,
  onCreate,
  onUpdate,
  onDelete,
}) => {
  const [filterCat, setFilterCat] = useState<'ALL' | SteeringCategory>('ALL');
  const [creating, setCreating] = useState(false);
  const [category, setCategory] = useState<SteeringCategory>('ARCHITECTURAL');
  const [ruleSummary, setRuleSummary] = useState('');
  const [ruleDetails, setRuleDetails] = useState('');
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editSummary, setEditSummary] = useState('');
  const [editDetails, setEditDetails] = useState('');
  const [busy, setBusy] = useState(false);

  const visible =
    filterCat === 'ALL' ? rules : rules.filter((r) => r.category === filterCat);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ruleSummary.trim() || !ruleDetails.trim()) return;
    setBusy(true);
    try {
      await onCreate({
        category,
        ruleSummary: ruleSummary.trim(),
        ruleDetails: ruleDetails.trim(),
      });
      setRuleSummary('');
      setRuleDetails('');
      setCreating(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="rounded-2xl bg-slate-900 border border-slate-800 p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Bot className="w-4 h-4 text-amber-400" />
            Agent Alignment &amp; Steering Rules ({rules.filter((r) => r.isActive).length} active)
          </h3>
          <p className="text-xs text-slate-400 mt-0.5">
            Active rules are automatically injected during this persona&apos;s MCP memory recall so agents
            avoid repeating past alignment mistakes. Strictly isolated per persona.
          </p>
        </div>
        <button
          type="button"
          onClick={() => setCreating((v) => !v)}
          className="px-3 py-1.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 text-white text-xs font-semibold inline-flex items-center gap-1.5"
        >
          <Plus className="w-3.5 h-3.5" /> Add Rule
        </button>
      </div>

      <div className="flex flex-wrap gap-1.5">
        {(['ALL', ...STEERING_CATEGORIES] as const).map((cat) => (
          <button
            key={cat}
            type="button"
            onClick={() => setFilterCat(cat)}
            className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition ${
              filterCat === cat
                ? 'bg-indigo-600/30 border-indigo-400 text-white'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-white'
            }`}
          >
            {cat === 'ALL' ? `All (${rules.length})` : cat}
          </button>
        ))}
      </div>

      {creating && (
        <form onSubmit={handleCreate} className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as SteeringCategory)}
              className="px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
            >
              {STEERING_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c} — {STEERING_CATEGORY_LABELS[c]}
                </option>
              ))}
            </select>
            <input
              value={ruleSummary}
              onChange={(e) => setRuleSummary(e.target.value)}
              placeholder="Rule summary (e.g., Treat Hub listings as hints, not truth)"
              className="sm:col-span-2 px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
              required
            />
          </div>
          <textarea
            rows={2}
            value={ruleDetails}
            onChange={(e) => setRuleDetails(e.target.value)}
            placeholder="Actionable guidance injected into agent context recall…"
            className="w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
            required
          />
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setCreating(false)}
              className="px-3 py-1.5 rounded-lg bg-slate-800 text-xs text-slate-300"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={busy}
              className="px-3 py-1.5 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-xs font-semibold text-white"
            >
              Save Rule
            </button>
          </div>
        </form>
      )}

      {visible.length === 0 ? (
        <p className="text-xs text-slate-400">
          No steering rules recorded for this persona yet. Rules appear here when you add one manually or
          when an agent commits a learned heuristic via <code className="text-slate-300">webring_record_steering_rule</code>.
        </p>
      ) : (
        <div className="space-y-2.5">
          {visible.map((rule) => {
            const isEditing = editingId === rule.id;
            return (
              <div
                key={rule.id}
                className={`p-3.5 rounded-xl border transition space-y-2 ${
                  rule.isActive
                    ? 'bg-slate-950 border-slate-800'
                    : 'bg-slate-950/40 border-slate-800/60 opacity-65'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/15 border border-amber-500/30 text-amber-300">
                      {rule.category}
                    </span>
                    <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 font-mono">
                      Injected {rule.hitCount}×
                    </span>
                    {!rule.isActive && (
                      <span className="text-[10px] px-2 py-0.5 rounded-full bg-slate-800 text-slate-400">
                        Paused
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void onUpdate(rule.id, { isActive: !rule.isActive })}
                      className={`px-2 py-1 rounded-lg text-[11px] font-semibold inline-flex items-center gap-1 ${
                        rule.isActive
                          ? 'bg-emerald-500/15 text-emerald-300 hover:bg-emerald-500/25'
                          : 'bg-slate-800 text-slate-400 hover:text-white'
                      }`}
                    >
                      <ShieldCheck className="w-3 h-3" />
                      {rule.isActive ? 'Active' : 'Enable'}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setEditingId(isEditing ? null : rule.id);
                        setEditSummary(rule.ruleSummary);
                        setEditDetails(rule.ruleDetails);
                      }}
                      className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
                      title="Edit rule"
                    >
                      <Pencil className="w-3 h-3" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDelete(rule.id)}
                      className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/25 text-rose-300"
                      title="Delete rule"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {isEditing ? (
                  <div className="space-y-2 pt-1">
                    <input
                      value={editSummary}
                      onChange={(e) => setEditSummary(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    <textarea
                      rows={2}
                      value={editDetails}
                      onChange={(e) => setEditDetails(e.target.value)}
                      className="w-full px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                    />
                    <div className="flex justify-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="px-2.5 py-1 rounded-lg bg-slate-800 text-xs text-slate-300 inline-flex items-center gap-1"
                      >
                        <X className="w-3 h-3" /> Cancel
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await onUpdate(rule.id, {
                            ruleSummary: editSummary.trim(),
                            ruleDetails: editDetails.trim(),
                          });
                          setEditingId(null);
                        }}
                        className="px-2.5 py-1 rounded-lg bg-indigo-600 text-xs font-semibold text-white inline-flex items-center gap-1"
                      >
                        <Check className="w-3 h-3" /> Save
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <p className="text-xs font-semibold text-white">{rule.ruleSummary}</p>
                    <p className="text-[11px] text-slate-400 mt-0.5 leading-relaxed">{rule.ruleDetails}</p>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
};
