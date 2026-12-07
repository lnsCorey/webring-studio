import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bot,
  MessageSquarePlus,
  Send,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import { SharedItem } from '../shared/schema';
import {
  DraftAnnotationRecord,
  insertAnnotationBlock,
  parseMarkdownAnnotations,
  STEERING_CATEGORIES,
  STEERING_CATEGORY_LABELS,
  SteeringCategory,
} from '../shared/annotations';
import { renderMarkdown } from '../shared/markdown';
import { KeyWitnessCheck, WebringHubApi, WebringHubView } from './WebringHubPanels';

export interface DraftSteeringModalProps {
  open: boolean;
  items: SharedItem[];
  personaId: string;
  webringHubApi?: WebringHubApi;
  webringHubs: WebringHubView[];
  existingAnnotations: DraftAnnotationRecord[];
  onClose: () => void;
  onRequestRevision: (params: {
    draftId: string;
    annotations: Array<{
      category: SteeringCategory;
      targetSnippet: string;
      feedback: string;
      instruction: string;
    }>;
  }) => Promise<void>;
  onRelease: () => Promise<void>;
}

/**
 * Interactive Human-in-the-Loop Draft Steering Modal (Phase 2 / Epic 2).
 *
 * Lets the operator highlight text in a held agent draft, insert structured
 * `> [!CRITIQUE: <CATEGORY>]` Markdown callouts, verify referenced peer keys
 * with Webring Hubs (`KeyWitnessCheck`), and click "Request Revision with Steering"
 * instead of a blind binary Deny.
 */
export const DraftSteeringModal: React.FC<DraftSteeringModalProps> = ({
  open,
  items,
  webringHubApi,
  webringHubs,
  existingAnnotations,
  onClose,
  onRequestRevision,
  onRelease,
}) => {
  const draftCandidates = useMemo(
    () => items.slice(0, 25),
    [items]
  );
  const [selectedDraftId, setSelectedDraftId] = useState<string>(draftCandidates[0]?.id || '');
  const selectedDraft = useMemo(
    () => draftCandidates.find((i) => i.id === selectedDraftId) || draftCandidates[0] || null,
    [draftCandidates, selectedDraftId]
  );

  const [annotatedText, setAnnotatedText] = useState<string>(selectedDraft?.commentary || '');
  const [lastDraftId, setLastDraftId] = useState<string>(selectedDraft?.id || '');
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [selectionRange, setSelectionRange] = useState<{ start: number; end: number }>({
    start: 0,
    end: 0,
  });
  const [snippet, setSnippet] = useState('');
  const [category, setCategory] = useState<SteeringCategory>('FACTUAL');
  const [feedback, setFeedback] = useState('');
  const [instruction, setInstruction] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  if (selectedDraft && selectedDraft.id !== lastDraftId) {
    setLastDraftId(selectedDraft.id);
    setAnnotatedText(selectedDraft.commentary || '');
    setPopoverOpen(false);
    setError('');
  }

  if (!open) return null;

  const parsedCritiques = parseMarkdownAnnotations(annotatedText);
  const draftExisting = selectedDraft
    ? existingAnnotations.filter((a) => a.draftId === selectedDraft.id)
    : [];
  const peerUrlToVerify = selectedDraft?.targetAuthorUrl || selectedDraft?.targetUrl || '';

  const handleOpenCritiquePopover = () => {
    const el = textareaRef.current;
    if (el) {
      const start = el.selectionStart ?? 0;
      const end = el.selectionEnd ?? start;
      const selected = annotatedText.slice(start, end).trim();
      setSelectionRange({ start, end });
      setSnippet(selected || selectedDraft?.title || 'Draft excerpt');
    } else {
      setSelectionRange({ start: annotatedText.length, end: annotatedText.length });
      setSnippet(selectedDraft?.title || 'Draft excerpt');
    }
    setFeedback('');
    setInstruction('');
    setError('');
    setPopoverOpen(true);
  };

  const handleInsertCritique = () => {
    if (!feedback.trim() || !instruction.trim()) {
      setError('Enter both Feedback and an actionable Instruction.');
      return;
    }
    const next = insertAnnotationBlock(annotatedText, selectionRange, {
      category,
      targetSnippet: snippet.trim() || 'Draft excerpt',
      feedback: feedback.trim(),
      instruction: instruction.trim(),
    });
    setAnnotatedText(next);
    setPopoverOpen(false);
    setError('');
  };

  const handleSubmitRevision = async () => {
    if (!selectedDraft) return;
    const critiques = parseMarkdownAnnotations(annotatedText);
    if (critiques.length === 0) {
      setError('Highlight text and add at least one critique callout before requesting revision.');
      return;
    }
    setBusy(true);
    setError('');
    try {
      await onRequestRevision({
        draftId: selectedDraft.id,
        annotations: critiques.map((c) => ({
          category: c.category,
          targetSnippet: c.targetSnippet,
          feedback: c.feedback,
          instruction: c.instruction,
        })),
      });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="draft-steering-title"
        className="w-full max-w-5xl max-h-[92vh] overflow-y-auto bg-slate-900 border border-slate-800 rounded-3xl shadow-2xl p-6 space-y-5"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 id="draft-steering-title" className="text-lg font-bold text-white flex items-center gap-2">
              <Bot className="w-5 h-5 text-amber-400" />
              Review &amp; Steer Held Agent Drafts
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Highlight any passage and add a structured <code className="text-amber-300">&gt; [!CRITIQUE]</code>{' '}
              callout. Your agent reads these via MCP, revises the draft, and saves persistent alignment rules.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300"
            aria-label="Close draft steering modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {draftCandidates.length === 0 ? (
          <p className="text-sm text-slate-400 py-8 text-center">
            No local draft items available to annotate yet.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="flex items-center gap-2 text-xs text-slate-300">
                <span className="font-semibold">Draft item:</span>
                <select
                  value={selectedDraft?.id || ''}
                  onChange={(e) => setSelectedDraftId(e.target.value)}
                  className="px-3 py-1.5 rounded-xl bg-slate-950 border border-slate-800 text-xs text-white focus:border-indigo-500 focus:outline-none"
                >
                  {draftCandidates.map((item) => (
                    <option key={item.id} value={item.id}>
                      [{item.type}] {item.title || item.id}
                    </option>
                  ))}
                </select>
              </label>

              <button
                type="button"
                onClick={handleOpenCritiquePopover}
                className="px-3 py-1.5 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/40 text-amber-200 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <MessageSquarePlus className="w-3.5 h-3.5" />
                Add Critique to Selection
              </button>
            </div>

            {peerUrlToVerify && webringHubs.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs text-slate-300">
                  <span className="font-semibold text-white">Referenced Peer URL:</span>{' '}
                  <span className="font-mono text-indigo-300">{peerUrlToVerify}</span>
                </div>
                <KeyWitnessCheck
                  api={webringHubApi}
                  webringHubs={webringHubs}
                  siteUrl={peerUrlToVerify}
                  emphasized={false}
                />
              </div>
            )}

            {popoverOpen && (
              <div className="p-4 rounded-2xl bg-slate-950 border border-amber-500/40 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold text-amber-300 flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5" /> Insert Structured Critique Callout
                  </span>
                  <button
                    type="button"
                    aria-label="Close critique callout"
                    onClick={() => setPopoverOpen(false)}
                    className="text-slate-400 hover:text-slate-200"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="block text-[11px] text-slate-400">
                    Category
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value as SteeringCategory)}
                      className="mt-1 w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
                    >
                      {STEERING_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {cat} — {STEERING_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block text-[11px] text-slate-400">
                    Target Snippet
                    <input
                      value={snippet}
                      onChange={(e) => setSnippet(e.target.value)}
                      className="mt-1 w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
                    />
                  </label>
                </div>
                <label className="block text-[11px] text-slate-400">
                  Feedback (Why this needs revision)
                  <input
                    value={feedback}
                    onChange={(e) => setFeedback(e.target.value)}
                    placeholder="e.g., This conflates a Hub hint with an Ed25519-verified signature."
                    className="mt-1 w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
                  />
                </label>
                <label className="block text-[11px] text-slate-400">
                  Actionable Instruction (How to fix &amp; remember)
                  <input
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                    placeholder="e.g., Label Hub-indexed items as unverified hints until directly synced."
                    className="mt-1 w-full px-2.5 py-1.5 rounded-xl bg-slate-900 border border-slate-800 text-xs text-white"
                  />
                </label>
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    onClick={() => setPopoverOpen(false)}
                    className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs text-slate-200"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleInsertCritique}
                    className="px-3 py-1.5 rounded-lg bg-amber-600 hover:bg-amber-500 text-xs font-semibold text-white"
                  >
                    Insert Callout
                  </button>
                </div>
              </div>
            )}

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px] text-slate-400">
                  <span className="font-semibold">Markdown Draft (highlight text to critique)</span>
                  <span>{parsedCritiques.length} callout(s) staged</span>
                </div>
                <textarea
                  ref={textareaRef}
                  rows={12}
                  value={annotatedText}
                  onChange={(e) => setAnnotatedText(e.target.value)}
                  className="w-full p-3 rounded-2xl bg-slate-950 border border-slate-800 text-xs font-mono text-slate-200 focus:border-amber-500 focus:outline-none"
                />
              </div>

              <div className="space-y-1.5">
                <div className="text-[11px] font-semibold text-slate-400">
                  Rendered Preview (Critiques stay local — never exported)
                </div>
                <div
                  className="h-[270px] overflow-y-auto p-3.5 rounded-2xl bg-slate-950 border border-slate-800 studio-prose text-xs text-slate-200"
                  dangerouslySetInnerHTML={{ __html: renderMarkdown(annotatedText || '*Empty draft*') }}
                />
              </div>
            </div>

            {draftExisting.length > 0 && (
              <div className="p-3 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5">
                <div className="text-[11px] font-semibold text-amber-300">
                  Already pending revision ({draftExisting.length})
                </div>
                {draftExisting.map((a) => (
                  <div key={a.id} className="text-[11px] text-slate-300">
                    <span className="font-mono text-amber-200">[{a.category}]</span> {a.feedback} →{' '}
                    <span className="text-slate-400">{a.instruction}</span>
                  </div>
                ))}
              </div>
            )}

            {error && (
              <div className="p-2.5 rounded-xl bg-rose-500/10 border border-rose-500/30 text-xs text-rose-200 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-slate-800">
              <button
                type="button"
                onClick={onClose}
                className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-xs font-semibold text-slate-200"
              >
                Keep Holding
              </button>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={busy || parsedCritiques.length === 0}
                  onClick={() => void handleSubmitRevision()}
                  className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-500 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <Send className="w-3.5 h-3.5" />
                  {busy ? 'Saving…' : 'Request Revision with Steering'}
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    await onRelease();
                    onClose();
                  }}
                  className="px-4 py-2 rounded-xl bg-emerald-700 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Release for Publishing
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
