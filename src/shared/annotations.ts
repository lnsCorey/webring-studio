/**
 * Inline Markdown Annotation & Analytical Steering Utilities (Phase 2 / Epic 2).
 *
 * Parses, inserts, and strips structured human critique callouts:
 *
 * > [!CRITIQUE: <CATEGORY>]
 * > **Original**: "<target text>"
 * > **Feedback**: <explanation>
 * > **Instruction**: <actionable guidance>
 */

export type SteeringCategory = 'FACTUAL' | 'SECURITY' | 'TONE_STYLE' | 'ARCHITECTURAL';

export const STEERING_CATEGORIES: SteeringCategory[] = [
  'FACTUAL',
  'SECURITY',
  'TONE_STYLE',
  'ARCHITECTURAL',
];

export const STEERING_CATEGORY_LABELS: Record<SteeringCategory, string> = {
  FACTUAL: 'Factual Accuracy',
  SECURITY: 'Security & Trust',
  TONE_STYLE: 'Tone & Style',
  ARCHITECTURAL: 'Architectural',
};

export interface AnnotationInput {
  category: SteeringCategory;
  targetSnippet: string;
  feedback: string;
  instruction: string;
}

export interface AnnotationItem extends AnnotationInput {
  rawBlock: string;
  startIndex: number;
  endIndex: number;
}

export interface DraftAnnotationRecord {
  id: string;
  draftId: string;
  personaId: string;
  category: SteeringCategory;
  targetSnippet: string;
  feedback: string;
  instruction: string;
  status: 'revision_requested' | 'resolved';
  createdAt: string;
}

export interface SteeringRuleRecord {
  id: string;
  personaId: string;
  category: SteeringCategory;
  ruleSummary: string;
  ruleDetails: string;
  originatingAnnotationId?: string;
  tags: string[];
  hitCount: number;
  isActive: boolean;
  createdAt: string;
}

export function isSteeringCategory(value: unknown): value is SteeringCategory {
  return typeof value === 'string' && (STEERING_CATEGORIES as string[]).includes(value);
}

const sanitizeLine = (text: string): string =>
  String(text || '')
    .replace(/\r?\n+/g, ' ')
    .trim();

/**
 * Formats an annotation input into the canonical Markdown critique callout block.
 */
export function formatAnnotationBlock(input: AnnotationInput): string {
  const snippet = sanitizeLine(input.targetSnippet).replace(/"/g, '\\"');
  const feedback = sanitizeLine(input.feedback);
  const instruction = sanitizeLine(input.instruction);
  return [
    `> [!CRITIQUE: ${input.category}]`,
    `> **Original**: "${snippet}"`,
    `> **Feedback**: ${feedback}`,
    `> **Instruction**: ${instruction}`,
  ].join('\n');
}

const CRITIQUE_BLOCK_REGEX =
  /(?:^|\n)(> \[!CRITIQUE:\s*(FACTUAL|SECURITY|TONE_STYLE|ARCHITECTURAL)\]\r?\n> \*\*Original\*\*:\s*"((?:\\.|[^"\r\n])*)"\r?\n> \*\*Feedback\*\*:\s*([^\r\n]*)\r?\n> \*\*Instruction\*\*:\s*([^\r\n]*))(?=\r?\n|$)/g;

/**
 * Extracts all structured `> [!CRITIQUE: ...]` blocks from an annotated Markdown string.
 */
export function parseMarkdownAnnotations(annotatedMarkdown: string): AnnotationItem[] {
  const text = String(annotatedMarkdown || '');
  const results: AnnotationItem[] = [];
  const regex = new RegExp(CRITIQUE_BLOCK_REGEX.source, 'g');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const rawBlock = match[1];
    const category = match[2] as SteeringCategory;
    const targetSnippet = match[3].replace(/\\"/g, '"').trim();
    const feedback = match[4].trim();
    const instruction = match[5].trim();
    const prefixOffset = match[0].startsWith('\n') ? 1 : 0;
    const startIndex = match.index + prefixOffset;
    const endIndex = startIndex + rawBlock.length;
    results.push({
      category,
      targetSnippet,
      feedback,
      instruction,
      rawBlock,
      startIndex,
      endIndex,
    });
  }
  return results;
}

/**
 * Removes all structured `> [!CRITIQUE: ...]` blocks from Markdown and normalizes spacing.
 * Used as a zero-leak safeguard before exporting static HTML, items.json, or /llms.txt.
 */
export function stripAnnotationsFromMarkdown(annotatedMarkdown: string): string {
  const text = String(annotatedMarkdown || '');
  const stripped = text.replace(
    /\r?\n?> \[!CRITIQUE:\s*(?:FACTUAL|SECURITY|TONE_STYLE|ARCHITECTURAL)\]\r?\n> \*\*Original\*\*:\s*"(?:\\.|[^"\r\n])*"\r?\n> \*\*Feedback\*\*:\s*[^\r\n]*\r?\n> \*\*Instruction\*\*:\s*[^\r\n]*\r?\n?/g,
    '\n'
  );
  return stripped.replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * Inserts a formatted critique callout block immediately after the paragraph/line
 * containing the given selection range.
 */
export function insertAnnotationBlock(
  markdown: string,
  selectionRange: { start: number; end: number },
  annotation: AnnotationInput
): string {
  const text = String(markdown || '');
  const clampedEnd = Math.max(0, Math.min(text.length, selectionRange.end));
  const nextNewline = text.indexOf('\n', clampedEnd);
  const insertAt = nextNewline === -1 ? text.length : nextNewline;
  const block = formatAnnotationBlock(annotation);
  const before = text.slice(0, insertAt).replace(/\s+$/, '');
  const after = text.slice(insertAt).replace(/^\s+/, '');
  if (!before && !after) return block;
  if (!after) return `${before}\n\n${block}`;
  if (!before) return `${block}\n\n${after}`;
  return `${before}\n\n${block}\n\n${after}`;
}

/**
 * Builds the standardized system context block injected during agent memory recall.
 */
export function formatSteeringRulesContextBlock(
  personaLabel: string,
  rules: Array<Pick<SteeringRuleRecord, 'category' | 'ruleSummary' | 'ruleDetails'>>
): string {
  if (!rules.length) return '';
  const lines = [
    `[ACTIVE ALIGNMENT & STEERING RULES FOR PERSONA: ${personaLabel}]`,
    ...rules.map((r) => {
      const detail = r.ruleDetails && r.ruleDetails !== r.ruleSummary ? ` — ${r.ruleDetails}` : '';
      return `- [${r.category}] ${r.ruleSummary}${detail}`;
    }),
    '[END ALIGNMENT RULES]',
  ];
  return lines.join('\n');
}
