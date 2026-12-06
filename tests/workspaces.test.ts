import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { PersonaManager } from '../electron/services/personaManager';
import { WebringMcpServer } from '../electron/mcp/mcpServer';
import { McpHttpServer } from '../electron/mcp/mcpHttpServer';
import { KeyCipher } from '../electron/security/keyVault';

function makeMockCipher(): KeyCipher {
  return {
    isAvailable: () => true,
    encrypt: (plainText: string) => Buffer.from(`sealed:${plainText}`, 'utf8'),
    decrypt: (buf: Buffer) => {
      const s = buf.toString('utf8');
      if (!s.startsWith('sealed:')) throw new Error('Bad mock ciphertext');
      return s.slice('sealed:'.length);
    },
  };
}

function collectFilesRecursive(dir: string): string[] {
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...collectFilesRecursive(full));
    else out.push(full);
  }
  return out;
}

describe('Workspace-Level Persona Grouping (0-or-More M:N Membership & Isolation)', () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'webring-workspaces-test-'));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('auto-migrates legacy v1 personas.json cleanly with 0 workspaces and All Personas active', () => {
    const legacy = {
      activePersonaId: 'default',
      personas: [
        {
          id: 'default',
          label: 'Primary Persona',
          dbFileName: 'webring-studio.sqlite',
          mediaDirName: 'media-store',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'persona-aaaa1111',
          label: 'Side Alias',
          dbFileName: 'persona-aaaa1111.sqlite',
          mediaDirName: 'media-store-persona-aaaa1111',
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
    };
    fs.writeFileSync(path.join(tmpDir, 'personas.json'), JSON.stringify(legacy, null, 2), 'utf8');

    const pm = new PersonaManager(tmpDir);
    try {
      const wsList = pm.listWorkspaces();
      expect(wsList.activeWorkspaceId).toBeNull();
      expect(wsList.activeWorkspaceHasPersonas).toBe(true);
      expect(wsList.workspaces).toHaveLength(0);

      const records = pm.listPersonaRecords();
      expect(records.map((r) => [r.id, r.workspaceIds, r.dbFileName])).toEqual([
        ['default', [], 'webring-studio.sqlite'],
        ['persona-aaaa1111', [], 'persona-aaaa1111.sqlite'],
      ]);
    } finally {
      pm.closeAll();
    }
  });

  it('self-heals dangling workspaceIds, invalid activeWorkspaceId, and duplicate workspace IDs without data loss', () => {
    const broken = {
      activeWorkspaceId: 'workspace-nonexistent',
      activePersonaId: 'persona-bbbb2222',
      workspaces: [
        { id: 'ws-1', name: 'Webring', intent: 'agent-dev', color: '#6366f1', createdAt: '2026-01-01T00:00:00.000Z' },
        { id: 'ws-1', name: 'Duplicate', intent: 'social', color: '#10b981', createdAt: '2026-01-01T00:00:00.000Z' },
      ],
      personas: [
        {
          id: 'default',
          label: 'Primary',
          workspaceIds: ['ws-1', 'ws-ghost', 'ws-1'],
          dbFileName: 'webring-studio.sqlite',
          mediaDirName: 'media-store',
          createdAt: '2026-01-01T00:00:00.000Z',
        },
        {
          id: 'persona-bbbb2222',
          label: 'Orphan',
          workspaceIds: ['ws-deleted'],
          dbFileName: 'persona-bbbb2222.sqlite',
          mediaDirName: 'media-store-persona-bbbb2222',
          createdAt: '2026-01-02T00:00:00.000Z',
        },
      ],
    };
    fs.writeFileSync(path.join(tmpDir, 'personas.json'), JSON.stringify(broken, null, 2), 'utf8');

    const pm = new PersonaManager(tmpDir);
    try {
      const wsList = pm.listWorkspaces();
      expect(wsList.workspaces).toHaveLength(1);
      expect(wsList.activeWorkspaceId).toBeNull();
      expect(pm.getPersonaWorkspaceIds('default')).toEqual(['ws-1']);
      expect(pm.getPersonaWorkspaceIds('persona-bbbb2222')).toEqual([]);
      expect(pm.getActivePersonaId()).toBe('persona-bbbb2222');
    } finally {
      pm.closeAll();
    }
  });

  it('supports 0, 1, or multiple workspace memberships, full editing, and safe vs exclusive cascade deletion', () => {
    const pm = new PersonaManager(tmpDir);
    try {
      // Empty workspace keeps getActiveContext() valid
      const rugWs = pm.createWorkspace({ name: 'Rug Hooking', intent: 'hobby', color: '#ec4899' });
      expect(rugWs.activeWorkspaceId).toBe(rugWs.created.id);
      expect(rugWs.activeWorkspaceHasPersonas).toBe(false);
      expect(pm.getActiveContext().persona.id).toBe('default');

      const devWs = pm.createWorkspace({ name: 'Webring Suite', intent: 'agent-dev', color: '#10b981' });

      // Create two personas: sharedHuman belongs to BOTH workspaces; agentOnly belongs ONLY to Webring Suite
      const sharedHuman = pm.createPersona({
        label: 'Corey',
        displayName: 'Corey',
        workspaceIds: [rugWs.created.id, devWs.created.id],
        siteUrl: 'https://corey.example',
      });
      const agentOnly = pm.createPersona({
        label: 'webring-pm',
        displayName: 'Webring PM',
        workspaceIds: [devWs.created.id],
        siteUrl: 'https://pm.example',
      });
      // Default persona belongs to 0 workspaces
      expect(pm.getPersonaWorkspaceIds('default')).toEqual([]);
      expect(pm.getPersonaWorkspaceIds(sharedHuman.created.id)).toEqual([rugWs.created.id, devWs.created.id]);
      expect(pm.getPersonaWorkspaceIds(agentOnly.created.id)).toEqual([devWs.created.id]);

      // Edit workspace metadata AND memberPersonaIds (adding default, removing sharedHuman)
      const originalDid = sharedHuman.created.did;
      const originalDb = sharedHuman.created.dbFileName;
      pm.updateWorkspace(rugWs.created.id, {
        name: 'Rug Hooking Club',
        description: 'Fiber arts community',
        memberPersonaIds: ['default'],
      });
      expect(pm.getPersonaWorkspaceIds('default')).toEqual([rugWs.created.id]);
      expect(pm.getPersonaWorkspaceIds(sharedHuman.created.id)).toEqual([devWs.created.id]);
      expect(sharedHuman.created.did).toBe(originalDid);
      expect(sharedHuman.created.dbFileName).toBe(originalDb);

      // Re-add sharedHuman to Rug Hooking via setPersonaWorkspaces (multi-workspace membership)
      pm.setPersonaWorkspaces(sharedHuman.created.id, [rugWs.created.id, devWs.created.id]);
      expect(pm.getPersonaWorkspaceIds(sharedHuman.created.id)).toEqual([rugWs.created.id, devWs.created.id]);

      // Non-destructive workspace delete removes rugWs grouping without touching any personas
      const sharedDbPath = path.join(tmpDir, sharedHuman.created.dbFileName);
      pm.deleteWorkspace(rugWs.created.id);
      expect(fs.existsSync(sharedDbPath)).toBe(true);
      expect(pm.getPersonaWorkspaceIds('default')).toEqual([]);
      expect(pm.getPersonaWorkspaceIds(sharedHuman.created.id)).toEqual([devWs.created.id]);

      // Re-create a second workspace for sharedHuman so it is shared across devWs + extraWs
      const extraWs = pm.createWorkspace({
        name: 'Developer Community',
        intent: 'community',
        memberPersonaIds: [sharedHuman.created.id],
      });
      expect(pm.getPersonaWorkspaceIds(sharedHuman.created.id)).toEqual([devWs.created.id, extraWs.created.id]);

      // Cascade delete on devWs ONLY deletes exclusive persona (agentOnly), keeping sharedHuman intact!
      const agentDbPath = path.join(tmpDir, agentOnly.created.dbFileName);
      expect(fs.existsSync(agentDbPath)).toBe(true);
      const delRes = pm.deleteWorkspace(devWs.created.id, { deleteExclusivePersonas: true });
      expect(delRes.removedPersonaIds).toEqual([agentOnly.created.id]);
      expect(fs.existsSync(agentDbPath)).toBe(false);
      expect(fs.existsSync(sharedDbPath)).toBe(true);
      expect(pm.getPersonaWorkspaceIds(sharedHuman.created.id)).toEqual([extraWs.created.id]);
    } finally {
      pm.closeAll();
    }
  });

  it('never leaks workspace IDs, names, or descriptions into any exported static site artifact', () => {
    const pm = new PersonaManager(tmpDir);
    try {
      const canaryName = 'SECRET_WORKSPACE_CANARY_NAME_9911';
      const canaryDesc = 'SECRET_WORKSPACE_CANARY_DESC_8822';
      const ws = pm.createWorkspace({ name: canaryName, description: canaryDesc, intent: 'agent-dev' });
      pm.createPersona({
        label: 'Public Agent',
        displayName: 'Public Agent',
        workspaceIds: [ws.created.id],
        siteUrl: 'https://agent.example',
      });

      const ctx = pm.getActiveContext();
      ctx.db.updateProfile({ publishSettings: { publishLlmsTxt: true } });
      ctx.db.createItem({ type: 'post', title: 'Hello', commentary: 'Public post body' });

      const exportDir = path.join(tmpDir, 'export-canary');
      ctx.siteGenerator.generateToDirectory(exportDir);
      const files = collectFilesRecursive(exportDir);
      expect(files.length).toBeGreaterThan(0);
      for (const file of files) {
        const text = fs.readFileSync(file, 'utf8');
        expect(text).not.toContain(ws.created.id);
        expect(text).not.toContain(canaryName);
        expect(text).not.toContain(canaryDesc);
      }
    } finally {
      pm.closeAll();
    }
  });

  it('jails workspace-scoped MCP tokens strictly to member personas (including shared personas) and seals them via KeyCipher', async () => {
    const cipher = makeMockCipher();
    const pm = new PersonaManager(tmpDir, { keyCipher: cipher });
    const mcp = new WebringMcpServer(pm);
    const httpSettingsPath = path.join(tmpDir, 'mcp-http.json');
    const httpServer = new McpHttpServer(mcp, { settingsPath: httpSettingsPath, keyCipher: cipher });

    try {
      const wsA = pm.createWorkspace({ name: 'Webring Suite', intent: 'agent-dev' });
      const wsB = pm.createWorkspace({ name: 'Rug Hooking', intent: 'hobby' });

      const personaA = pm.createPersona({
        label: 'webring-pm',
        displayName: 'Webring PM',
        workspaceIds: [wsA.created.id],
        siteUrl: 'https://pm.example',
      });
      const sharedPersona = pm.createPersona({
        label: 'Corey',
        displayName: 'Corey Shared',
        workspaceIds: [wsA.created.id, wsB.created.id],
        siteUrl: 'https://corey.example',
      });
      const personaB = pm.createPersona({
        label: 'rug-crafter',
        displayName: 'Rug Crafter',
        workspaceIds: [wsB.created.id],
        siteUrl: 'https://rugs.example',
      });

      // Studio UI is actively viewing Persona B in Workspace B!
      pm.switchPersona(personaB.created.id);
      expect(pm.getActivePersonaId()).toBe(personaB.created.id);

      const createdToken = httpServer.createWorkspaceToken(wsA.created.id, 'Antigravity Team');

      // Token must be sealed on disk with enc:v1:
      const rawSettings = fs.readFileSync(httpSettingsPath, 'utf8');
      expect(rawSettings).toContain('enc:v1:');
      expect(rawSettings).not.toContain(createdToken.accessToken);

      const rpc = async (token: string, method: string, params: Record<string, unknown> = {}) => {
        const authScope = httpServer.resolveBearerToken(`Bearer ${token}`);
        if (!authScope) return { httpStatus: 401, body: null };
        const body = await mcp.handleJsonRpc({ jsonrpc: '2.0', id: 1, method, params }, authScope);
        return { httpStatus: 200, body };
      };

      // 1. webring_list_workspaces returns ONLY Workspace A
      const listWsRes = await rpc(createdToken.accessToken, 'tools/call', {
        name: 'webring_list_workspaces',
        arguments: {},
      });
      const wsPayload = JSON.parse(listWsRes.body!.result!.content[0].text);
      expect(wsPayload.workspaces.map((w: { id: string }) => w.id)).toEqual([wsA.created.id]);

      // 2. webring_list_personas returns Persona A + Shared Persona (never Persona B or unassigned default)
      const listPersRes = await rpc(createdToken.accessToken, 'tools/call', {
        name: 'webring_list_personas',
        arguments: { workspaceId: wsB.created.id },
      });
      const persPayload = JSON.parse(listPersRes.body!.result!.content[0].text);
      expect(persPayload.personas.map((p: { id: string }) => p.id).sort()).toEqual(
        [personaA.created.id, sharedPersona.created.id].sort()
      );

      // 3. Omitted personaId resolves inside Workspace A (never leaks UI's active Persona B!)
      const omittedRes = await rpc(createdToken.accessToken, 'tools/call', {
        name: 'webring_get_profile',
        arguments: {},
      });
      const omittedProfile = JSON.parse(omittedRes.body!.result!.content[0].text);
      expect(['Webring PM', 'Corey Shared']).toContain(omittedProfile.displayName);

      // 4. Shared persona IS accessible by Workspace A token
      const sharedRes = await rpc(createdToken.accessToken, 'tools/call', {
        name: 'webring_get_profile',
        arguments: { personaId: sharedPersona.created.id },
      });
      expect(JSON.parse(sharedRes.body!.result!.content[0].text).displayName).toBe('Corey Shared');

      // 5. Explicit Persona B, unassigned 'default', and path-traversal IDs are all rejected
      for (const forbiddenId of [personaB.created.id, 'default', `../${personaB.created.id}`]) {
        const badRes = await rpc(createdToken.accessToken, 'tools/call', {
          name: 'webring_get_profile',
          arguments: { personaId: forbiddenId },
        });
        expect(badRes.body!.result!.isError).toBe(true);
      }

      // 6. webring_switch_persona is blocked for workspace-scoped tokens
      const switchRes = await rpc(createdToken.accessToken, 'tools/call', {
        name: 'webring_switch_persona',
        arguments: { personaId: personaA.created.id },
      });
      expect(switchRes.body!.result!.isError).toBe(true);

      // 7. resources/read webring://active/bundle stays inside Workspace A
      const resRead = await rpc(createdToken.accessToken, 'resources/read', {
        uri: 'webring://active/bundle',
      });
      const bundle = JSON.parse(resRead.body!.result!.contents[0].text);
      expect(['Webring PM', 'Corey Shared']).toContain(bundle.profile.displayName);

      // 8. Revoking the token immediately returns HTTP 401
      expect(httpServer.revokeWorkspaceToken(createdToken.summary.id)).toBe(true);
      const revokedRes = await rpc(createdToken.accessToken, 'tools/call', {
        name: 'webring_list_workspaces',
        arguments: {},
      });
      expect(revokedRes.httpStatus).toBe(401);
    } finally {
      await httpServer.stop();
      pm.closeAll();
    }
  });
});
