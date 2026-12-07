import React, { useEffect, useState } from 'react';
import { Modal } from './Modal';
import {
  AlertTriangle,
  CheckCircle2,
  FolderOutput,
  Globe,
  Loader2,
  Server,
  Trash2,
  UploadCloud,
  X,
  XCircle,
} from 'lucide-react';

export interface PersonaCleanupTargetsView {
  personaId: string;
  isPrimary: boolean;
  displayName: string;
  siteUrl: string;
  relay?: {
    url: string;
    handle: string;
    siteUrl: string;
    trackedFiles: number;
  };
  github?: {
    owner: string;
    repo: string;
    branch: string;
    hasToken: boolean;
    trackedFiles: number;
  };
  remoteHost?: {
    protocol: 'sftp' | 'ftp';
    host: string;
    port: number;
    remotePath: string;
    trackedFiles: number;
  };
  localFolder?: {
    path: string;
    hasMarker: boolean;
    trackedFiles: number;
  };
  hubListings: Array<{ url: string; title: string }>;
  apMailbox?: {
    hubUrl: string;
    handle: string;
  };
}

export interface PersonaCleanupOptionsPayload {
  deleteRelay?: boolean;
  relayMode?: 'release' | 'tombstone';
  deleteGitHub?: boolean;
  githubMode?: 'disable-and-wipe' | 'delete-repo' | 'tombstone' | 'disable-only';
  deleteRemoteHost?: boolean;
  remoteHostMode?: 'delete' | 'tombstone';
  deleteLocalFolder?: boolean;
  unlistHubs?: boolean;
  unregisterApMailbox?: boolean;
  deleteLocalPersona?: boolean;
  abortLocalDeleteOnRemoteError?: boolean;
}

export interface PersonaDeleteResponse {
  ok?: boolean;
  localDeleted?: boolean;
  results?: Array<{ target: string; ok: boolean; message: string }>;
  activePersonaId: string;
  personas: unknown[];
}

interface DeletePersonaModalProps {
  personaId: string;
  label: string;
  isPrimary: boolean;
  onLoadPlan: (personaId: string) => Promise<PersonaCleanupTargetsView>;
  onExecute: (personaId: string, options: PersonaCleanupOptionsPayload) => Promise<PersonaDeleteResponse>;
  onClose: () => void;
  onFinished: (res: PersonaDeleteResponse) => void;
}

export const DeletePersonaModal: React.FC<DeletePersonaModalProps> = ({
  personaId,
  label,
  isPrimary,
  onLoadPlan,
  onExecute,
  onClose,
  onFinished,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [plan, setPlan] = useState<PersonaCleanupTargetsView | null>(null);

  const [deleteRelay, setDeleteRelay] = useState(true);
  const [relayMode, setRelayMode] = useState<'release' | 'tombstone'>('release');
  const [deleteGitHub, setDeleteGitHub] = useState(true);
  const [githubMode, setGithubMode] = useState<'disable-and-wipe' | 'delete-repo' | 'tombstone'>('disable-and-wipe');
  const [deleteRemoteHost, setDeleteRemoteHost] = useState(true);
  const [remoteHostMode, setRemoteHostMode] = useState<'delete' | 'tombstone'>('delete');
  const [deleteLocalFolder, setDeleteLocalFolder] = useState(false);
  const [unlistHubs, setUnlistHubs] = useState(true);
  const [unregisterApMailbox, setUnregisterApMailbox] = useState(true);
  const [abortOnRemoteError, setAbortOnRemoteError] = useState(true);

  const [running, setRunning] = useState(false);
  const [results, setResults] = useState<Array<{ target: string; ok: boolean; message: string }> | null>(null);
  const [localDeleted, setLocalDeleted] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError('');
    onLoadPlan(personaId)
      .then((p) => {
        if (!active) return;
        setPlan(p);
        setDeleteRelay(Boolean(p.relay));
        setDeleteGitHub(Boolean(p.github?.hasToken));
        setDeleteRemoteHost(Boolean(p.remoteHost));
        setDeleteLocalFolder(false);
        setUnlistHubs(p.hubListings.length > 0);
        setUnregisterApMailbox(Boolean(p.apMailbox));
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [personaId]);

  const runAction = async (overrideAbortOnError?: boolean) => {
    setRunning(true);
    try {
      const res = await onExecute(personaId, {
        deleteRelay: Boolean(plan?.relay && deleteRelay),
        relayMode,
        deleteGitHub: Boolean(plan?.github?.hasToken && deleteGitHub),
        githubMode,
        deleteRemoteHost: Boolean(plan?.remoteHost && deleteRemoteHost),
        remoteHostMode,
        deleteLocalFolder: Boolean(plan?.localFolder?.hasMarker && deleteLocalFolder),
        unlistHubs: Boolean((plan?.hubListings.length || 0) > 0 && unlistHubs),
        unregisterApMailbox: Boolean(plan?.apMailbox && unregisterApMailbox),
        deleteLocalPersona: !isPrimary,
        abortLocalDeleteOnRemoteError:
          overrideAbortOnError !== undefined ? overrideAbortOnError : abortOnRemoteError,
      });
      setResults(res.results || []);
      setLocalDeleted(Boolean(res.localDeleted));
      if (res.localDeleted || (isPrimary && res.ok !== false)) {
        onFinished(res);
      }
    } catch (err) {
      setResults([
        {
          target: 'Cleanup',
          ok: false,
          message: err instanceof Error ? err.message : String(err),
        },
      ]);
    } finally {
      setRunning(false);
    }
  };

  const hasAnyRemoteTarget = Boolean(
    plan?.relay ||
      plan?.github ||
      plan?.remoteHost ||
      plan?.localFolder ||
      (plan?.hubListings.length || 0) > 0 ||
      plan?.apMailbox
  );
  const hasAnyFailure = Boolean(results && results.some((r) => !r.ok));

  return (
    <Modal
      open
      onClose={() => { if (!running) onClose(); }}
      labelledBy="delete-persona-modal-title"
      backdropClassName="fixed inset-0 z-[60] bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      dialogClassName="bg-slate-900 border border-slate-800 rounded-2xl w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden shadow-2xl"
    >
        <div className="p-5 border-b border-slate-800 flex items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-rose-500/15 border border-rose-500/30 flex items-center justify-center shrink-0">
              <AlertTriangle className="w-5 h-5 text-rose-400" />
            </div>
            <div>
              <h2 id="delete-persona-modal-title" className="text-base font-bold text-white">
                {isPrimary
                  ? `Take Hosted Site Offline — "${label}"`
                  : `Delete Persona & Hosted Content — "${label}"`}
              </h2>
              <p className="text-xs text-slate-400 mt-0.5">
                {isPrimary
                  ? 'Your primary local persona stays in Studio, while selected remote hosts and Hub listings are cleaned up or voided.'
                  : 'Choose which remote hosts and services to wipe before permanently deleting this persona’s local SQLite database and signing key.'}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            disabled={running}
            className="p-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 disabled:opacity-50"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-4 text-xs">
          {loading && (
            <div className="flex items-center gap-2 text-slate-300 py-6 justify-center">
              <Loader2 className="w-4 h-4 animate-spin text-indigo-400" />
              Inspecting configured hosting targets for this persona…
            </div>
          )}

          {loadError && (
            <div className="p-3 rounded-xl bg-rose-950/50 border border-rose-500/40 text-rose-200">
              Could not inspect persona targets: {loadError}
            </div>
          )}

          {!loading && plan && (
            <>
              {!hasAnyRemoteTarget ? (
                <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-slate-300">
                  No remote hosts, Hub listings, or export folders are configured for this persona.
                  {!isPrimary && ' Only its local SQLite database and media folder will be deleted.'}
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
                    Hosted Content &amp; Connected Services
                  </div>

                  {/* Community Relay */}
                  {plan.relay && (
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deleteRelay}
                          onChange={(e) => setDeleteRelay(e.target.checked)}
                          disabled={running}
                          className="mt-0.5 accent-rose-500"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-white flex items-center gap-1.5">
                            <UploadCloud className="w-3.5 h-3.5 text-emerald-400" />
                            Community Relay
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate">
                            {plan.relay.siteUrl}
                          </div>
                        </div>
                      </label>
                      {deleteRelay && (
                        <div className="pl-6 flex flex-wrap gap-3 text-[11px] text-slate-300">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="relayMode"
                              checked={relayMode === 'release'}
                              onChange={() => setRelayMode('release')}
                              disabled={running}
                            />
                            Delete hosted files &amp; release handle (recommended)
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="relayMode"
                              checked={relayMode === 'tombstone'}
                              onChange={() => setRelayMode('tombstone')}
                              disabled={running}
                            />
                            Void with blank tombstones
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {/* GitHub Pages */}
                  {plan.github && (
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deleteGitHub}
                          onChange={(e) => setDeleteGitHub(e.target.checked)}
                          disabled={running || !plan.github.hasToken}
                          className="mt-0.5 accent-rose-500"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-white flex items-center gap-1.5">
                            <Globe className="w-3.5 h-3.5 text-slate-200" />
                            GitHub Pages
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate">
                            {plan.github.owner}/{plan.github.repo} ({plan.github.branch})
                          </div>
                          {!plan.github.hasToken && (
                            <div className="text-[11px] text-amber-300 mt-0.5">
                              No GitHub token saved — reconnect GitHub on this persona to clean it automatically.
                            </div>
                          )}
                        </div>
                      </label>
                      {deleteGitHub && plan.github.hasToken && (
                        <div className="pl-6 space-y-1.5 text-[11px] text-slate-300">
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="githubMode"
                              checked={githubMode === 'disable-and-wipe'}
                              onChange={() => setGithubMode('disable-and-wipe')}
                              disabled={running}
                            />
                            Disable Pages &amp; remove Studio files from branch (recommended)
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="githubMode"
                              checked={githubMode === 'tombstone'}
                              onChange={() => setGithubMode('tombstone')}
                              disabled={running}
                            />
                            Disable Pages &amp; overwrite with blank tombstone documents
                          </label>
                          <label className="flex items-center gap-1.5 cursor-pointer text-rose-300">
                            <input
                              type="radio"
                              name="githubMode"
                              checked={githubMode === 'delete-repo'}
                              onChange={() => setGithubMode('delete-repo')}
                              disabled={running}
                            />
                            Delete the entire GitHub repository (falls back to branch wipe if token lacks repo-admin scope)
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {/* SFTP / FTP Web Host */}
                  {plan.remoteHost && (
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deleteRemoteHost}
                          onChange={(e) => setDeleteRemoteHost(e.target.checked)}
                          disabled={running}
                          className="mt-0.5 accent-rose-500"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-white flex items-center gap-1.5">
                            <Server className="w-3.5 h-3.5 text-indigo-400" />
                            {plan.remoteHost.protocol.toUpperCase()} Web Host
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate">
                            {plan.remoteHost.protocol}://{plan.remoteHost.host}:{plan.remoteHost.port}
                            {plan.remoteHost.remotePath}
                          </div>
                        </div>
                      </label>
                      {deleteRemoteHost && (
                        <div className="pl-6 flex flex-wrap gap-3 text-[11px] text-slate-300">
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="remoteHostMode"
                              checked={remoteHostMode === 'delete'}
                              onChange={() => setRemoteHostMode('delete')}
                              disabled={running}
                            />
                            Delete Studio-managed files (falls back to blank tombstones if server blocks deletes)
                          </label>
                          <label className="inline-flex items-center gap-1.5 cursor-pointer">
                            <input
                              type="radio"
                              name="remoteHostMode"
                              checked={remoteHostMode === 'tombstone'}
                              onChange={() => setRemoteHostMode('tombstone')}
                              disabled={running}
                            />
                            Void with blank tombstones
                          </label>
                        </div>
                      )}
                    </div>
                  )}

                  {/* Hub Listings & ActivityPub Mailbox */}
                  {(plan.hubListings.length > 0 || plan.apMailbox) && (
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800 space-y-2">
                      {plan.hubListings.length > 0 && (
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={unlistHubs}
                            onChange={(e) => setUnlistHubs(e.target.checked)}
                            disabled={running}
                            className="mt-0.5 accent-rose-500"
                          />
                          <div>
                            <div className="font-semibold text-white">
                              Unlist from {plan.hubListings.length} Webring Hub{plan.hubListings.length === 1 ? '' : 's'}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              {plan.hubListings.map((h) => h.title).join(', ')}
                            </div>
                          </div>
                        </label>
                      )}
                      {plan.apMailbox && (
                        <label className="flex items-start gap-2.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={unregisterApMailbox}
                            onChange={(e) => setUnregisterApMailbox(e.target.checked)}
                            disabled={running}
                            className="mt-0.5 accent-rose-500"
                          />
                          <div>
                            <div className="font-semibold text-white">
                              Release ActivityPub Mailbox (@{plan.apMailbox.handle})
                            </div>
                            <div className="font-mono text-[11px] text-slate-400">
                              {plan.apMailbox.hubUrl}
                            </div>
                          </div>
                        </label>
                      )}
                    </div>
                  )}

                  {/* Local Export Folder */}
                  {plan.localFolder && (
                    <div className="p-3.5 rounded-xl bg-slate-950 border border-slate-800">
                      <label className="flex items-start gap-2.5 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={deleteLocalFolder}
                          onChange={(e) => setDeleteLocalFolder(e.target.checked)}
                          disabled={running || !plan.localFolder.hasMarker}
                          className="mt-0.5 accent-rose-500"
                        />
                        <div className="flex-1 min-w-0">
                          <div className="font-semibold text-white flex items-center gap-1.5">
                            <FolderOutput className="w-3.5 h-3.5 text-emerald-400" />
                            Local Export Folder (optional)
                          </div>
                          <div className="font-mono text-[11px] text-slate-400 truncate">
                            {plan.localFolder.path}
                          </div>
                          {!plan.localFolder.hasMarker && (
                            <div className="text-[11px] text-slate-400 mt-0.5">
                              Folder does not contain a Studio export marker — will not be modified.
                            </div>
                          )}
                        </div>
                      </label>
                    </div>
                  )}
                </div>
              )}

              {!isPrimary && hasAnyRemoteTarget && (
                <label className="flex items-start gap-2.5 p-3 rounded-xl bg-amber-950/25 border border-amber-500/30 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={abortOnRemoteError}
                    onChange={(e) => setAbortOnRemoteError(e.target.checked)}
                    disabled={running}
                    className="mt-0.5 accent-amber-500"
                  />
                  <span className="text-[11px] text-amber-200/90 leading-relaxed">
                    <strong>Keep local persona if any remote cleanup fails</strong> (recommended —
                    preserves your Ed25519 signing key and host credentials so you can retry without
                    leaving orphaned content online).
                  </span>
                </label>
              )}

              {/* Results log */}
              {results && results.length > 0 && (
                <div className="space-y-1.5 p-3.5 rounded-xl bg-slate-950 border border-slate-800">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-1">
                    Cleanup Results
                  </div>
                  {results.map((r, i) => (
                    <div key={i} className="flex items-start gap-2 text-[11px]">
                      {r.ok ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0 mt-0.5" />
                      ) : (
                        <XCircle className="w-3.5 h-3.5 text-rose-400 shrink-0 mt-0.5" />
                      )}
                      <div>
                        <span className="font-semibold text-slate-200">{r.target}:</span>{' '}
                        <span className={r.ok ? 'text-slate-300' : 'text-rose-300'}>{r.message}</span>
                      </div>
                    </div>
                  ))}
                  {!isPrimary && !localDeleted && hasAnyFailure && (
                    <div className="pt-2 text-[11px] text-amber-300">
                      Local persona was preserved so you can retry or force-delete below.
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <div className="p-4 border-t border-slate-800 bg-slate-950/60 flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            disabled={running}
            className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold disabled:opacity-50"
          >
            {results && (localDeleted || (isPrimary && !hasAnyFailure)) ? 'Close' : 'Cancel'}
          </button>

          {!isPrimary && !localDeleted && hasAnyFailure && (
            <button
              type="button"
              onClick={() => void runAction(false)}
              disabled={running}
              className="px-3.5 py-2 rounded-xl bg-amber-600/20 hover:bg-amber-600/30 border border-amber-500/40 text-amber-200 text-xs font-semibold disabled:opacity-50"
            >
              Delete Local Persona Anyway
            </button>
          )}

          {(!results || hasAnyFailure) && (
            <button
              type="button"
              onClick={() => void runAction()}
              disabled={loading || running}
              className="px-4 py-2 rounded-xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold flex items-center gap-1.5 disabled:opacity-50"
            >
              {running ? (
                <>
                  <Loader2 className="w-3.5 h-3.5 animate-spin" /> Cleaning up…
                </>
              ) : (
                <>
                  <Trash2 className="w-3.5 h-3.5" />
                  {isPrimary
                    ? hasAnyFailure
                      ? 'Retry Cleanup'
                      : 'Take Hosted Site Offline'
                    : hasAnyFailure
                      ? 'Retry & Delete Persona'
                      : 'Delete Selected & Persona'}
                </>
              )}
            </button>
          )}
        </div>
    </Modal>
  );
};
