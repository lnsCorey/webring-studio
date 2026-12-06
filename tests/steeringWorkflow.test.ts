import { afterEach, describe, expect, it } from 'vitest';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import {
  formatAnnotationBlock,
  formatSteeringRulesContextBlock,
  insertAnnotationBlock,
  parseMarkdownAnnotations,
  stripAnnotationsFromMarkdown,
} from '../src/shared/annotations';
import { PersonaManager } from '../electron/services/personaManager';
import { WebringMcpServer } from '../electron/mcp/mcpServer';

const tempDirs: string[] = [];
const managers: PersonaManager[] = [];

function createTempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-steering-test-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (managers.length) {
    try {
      managers.pop()?.close();
    } catch {
      // ignore
    }
  }
  while (tempDirs.length) {
    const dir = tempDirs.pop()!;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {
      // ignore
    }
  }
});

describe('Inline Markdown Annotation Parser (Phase 2 / Epic 2)', () => {
  it('formats, inserts, parses, and cleanly strips structured critique callouts', () => {
    const original =
      'Webring Hubs are the single source of truth for all keys.\n\nSecond paragraph remains intact.';
    const range = { start: 0, end: 57 };
    const annotated = insertAnnotationBlock(original, range, {
      category: 'ARCHITECTURAL',
      targetSnippet: 'Webring Hubs are the single source of truth',
      feedback: 'Hubs are discovery hints, not ground truth.',
      instruction: 'State that Studio relies on local Ed25519 TOFU key pinning.',
    });

    expect(annotated).toContain('> [!CRITIQUE: ARCHITECTURAL]');
    const parsed = parseMarkdownAnnotations(annotated);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].category).toBe('ARCHITECTURAL');
    expect(parsed[0].targetSnippet).toBe('Webring Hubs are the single source of truth');
    expect(parsed[0].feedback).toBe('Hubs are discovery hints, not ground truth.');
    expect(parsed[0].instruction).toBe(
      'State that Studio relies on local Ed25519 TOFU key pinning.'
    );

    // Zero-leak stripping safeguard
    const stripped = stripAnnotationsFromMarkdown(annotated);
    expect(stripped).not.toContain('[!CRITIQUE:');
    expect(stripped).toContain('Webring Hubs are the single source of truth');
    expect(stripped).toContain('Second paragraph remains intact.');
  });

  it('formats active alignment rules context block cleanly', () => {
    const block = formatSteeringRulesContextBlock('Codemancer', [
      {
        category: 'SECURITY',
        ruleSummary: 'Wrap external peer replies in untrusted envelopes',
        ruleDetails: 'ActivityPub and Bluesky replies are honor-system bridges.',
      },
    ]);
    expect(block).toContain('[ACTIVE ALIGNMENT & STEERING RULES FOR PERSONA: Codemancer]');
    expect(block).toContain('- [SECURITY] Wrap external peer replies in untrusted envelopes');
    expect(block).toContain('[END ALIGNMENT RULES]');
  });

  it('handles escaped quotes in target snippets', () => {
    const block = formatAnnotationBlock({
      category: 'TONE_STYLE',
      targetSnippet: 'Say "never" loudly',
      feedback: 'Too absolute.',
      instruction: 'Use measured phrasing.',
    });
    const parsed = parseMarkdownAnnotations(block);
    expect(parsed).toHaveLength(1);
    expect(parsed[0].targetSnippet).toBe('Say "never" loudly');
  });
});

describe('Steering Loop SQLite Migration 13 & MCP Tools (Phase 2 / Epic 2)', () => {
  it('persists draft annotations, records steering rules via MCP, injects them in recall, and isolates personas', async () => {
    const baseDir = createTempDir();
    const pm = new PersonaManager(baseDir);
    managers.push(pm);
    const mcp = new WebringMcpServer(pm, baseDir);
    mcp.setReadOnlyMode(false);

    const p1 = pm.getActiveContext();
    const draft = p1.db.createItem({
      type: 'post',
      title: 'Bridge Architecture Note',
      commentary: 'ActivityPub deletions are mathematically guaranteed.',
      tags: ['architecture'],
    });

    const ann = p1.db.saveDraftAnnotation({
      draftId: draft.id,
      personaId: p1.persona.id,
      category: 'SECURITY',
      targetSnippet: 'ActivityPub deletions are mathematically guaranteed.',
      feedback: 'Delete(Tombstone) relies on voluntary remote server compliance.',
      instruction: 'Describe ActivityPub bridges as honor-system external relays.',
    });

    // 1. Agent retrieves pending annotations via MCP
    const getRes = (await mcp.handleJsonRpc({
      jsonrpc: '2.0',
      id: 1,
      method: 'tools/call',
      params: {
        name: 'webring_get_draft_annotations',
        arguments: { personaId: p1.persona.id, draftId: draft.id },
      },
    })) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
    expect(getRes.result?.isError).not.toBe(true);
    const getPayload = JSON.parse(getRes.result?.content?.[0]?.text || '{}');
    expect(getPayload.annotations).toHaveLength(1);
    expect(getPayload.annotatedText).toContain('> [!CRITIQUE: SECURITY]');

    // 2. Agent records a persistent steering rule via MCP
    const recRes = (await mcp.handleJsonRpc({
      jsonrpc: '2.0',
      id: 2,
      method: 'tools/call',
      params: {
        name: 'webring_record_steering_rule',
        arguments: {
          personaId: p1.persona.id,
          category: 'SECURITY',
          ruleSummary: 'ActivityPub deletions are voluntary honor-system tombstones',
          ruleDetails: 'Never claim remote ActivityPub or Bluesky deletions are mathematically guaranteed.',
          originatingAnnotationId: ann.id,
          tags: ['activitypub', 'trust'],
        },
      },
    })) as { result?: { content?: Array<{ text?: string }>; isError?: boolean } };
    expect(recRes.result?.isError, recRes.result?.content?.[0]?.text).not.toBe(true);
    const rule = JSON.parse(recRes.result?.content?.[0]?.text || '{}');
    expect(rule.id).toMatch(/^rule-/);
    expect(rule.isActive).toBe(true);
    expect(rule.originatingAnnotationId).toBe(ann.id);

    // 3. recallMemoryContext injects active rules and increments hit_count
    const recall1 = p1.db.recallMemoryContext({ topic: 'ActivityPub' });
    expect(recall1.steeringContextBlock).toContain('[ACTIVE ALIGNMENT & STEERING RULES FOR PERSONA:');
    expect(recall1.steeringContextBlock).toContain('ActivityPub deletions are voluntary honor-system tombstones');
    const rulesAfterRecall = p1.db.listSteeringRules({ activeOnly: true });
    expect(rulesAfterRecall[0].hitCount).toBe(1);

    // 4. Disabling rule removes it from future context recall
    p1.db.updateSteeringRule(rule.id, { isActive: false });
    const recall2 = p1.db.recallMemoryContext({ topic: 'ActivityPub' });
    expect(recall2.steeringContextBlock).toBeUndefined();

    // 5. Strict persona isolation: second persona sees zero rules from first persona
    pm.createPersona({
      label: 'Isolated Persona',
      displayName: 'Isolated Persona',
    });
    const p2Ctx = pm.getActiveContext();
    expect(p2Ctx.persona.id).not.toBe(p1.persona.id);
    expect(p2Ctx.db.listSteeringRules({})).toHaveLength(0);
    expect(p2Ctx.db.listDraftAnnotations({ status: 'all' })).toHaveLength(0);
  });
});
