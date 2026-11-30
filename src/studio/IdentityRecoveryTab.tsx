import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Copy,
  Download,
  KeyRound,
  Lock,
  RefreshCw,
  ShieldCheck,
  Upload,
} from 'lucide-react';

export interface PortableVaultMetaView {
  format: string;
  createdAt: string;
  personaLabel: string;
  displayName: string;
  siteUrl: string;
  did: string;
  publicKeyFingerprint: string;
  includesPublishCredentials: boolean;
}

export interface IdentityRecoveryApi {
  pickVaultExportPath?: () => Promise<string | null>;
  pickVaultImportPath?: () => Promise<string | null>;
  exportPortableVault?: (
    filePath: string,
    passphrase: string,
    options?: { includePublishCredentials?: boolean }
  ) => Promise<{ filePath: string; sizeBytes: number; meta: PortableVaultMetaView }>;
  inspectPortableVault?: (filePath: string) => Promise<PortableVaultMetaView>;
  restorePortableVault?: (
    filePath: string,
    passphrase: string,
    personaId?: string
  ) => Promise<{ safetyBackupPath: string; meta: PortableVaultMetaView; publicKeyFingerprint: string }>;
  rotateKeyToSeedPhrase?: (wordCount?: 12 | 24) => Promise<{
    phrase: string;
    publicKeyFingerprint: string;
    rotationCount: number;
  }>;
  previewSeedPhraseKey?: (phrase: string) => Promise<{
    valid: boolean;
    wordCount: number;
    publicKeyFingerprint?: string;
    error?: string;
  }>;
  restoreKeyFromSeedPhrase?: (phrase: string) => Promise<{
    publicKeyPem: string;
    publicKeyFingerprint: string;
  }>;
}

export interface IdentityRecoveryTabProps {
  api: IdentityRecoveryApi;
  activePersonaId: string;
  onRecovered: () => Promise<void> | void;
  onNotice: (notice: { kind: 'ok' | 'error'; text: string }) => void;
}

export const IdentityRecoveryTab: React.FC<IdentityRecoveryTabProps> = ({
  api,
  activePersonaId,
  onRecovered,
  onNotice,
}) => {
  const [busy, setBusy] = useState<string | null>(null);

  // Portable Vault Export state
  const [exportPass, setExportPass] = useState('');
  const [exportPassConfirm, setExportPassConfirm] = useState('');
  const [includeCreds, setIncludeCreds] = useState(false);

  // Portable Vault Restore state
  const [importPath, setImportPath] = useState<string | null>(null);
  const [importMeta, setImportMeta] = useState<PortableVaultMetaView | null>(null);
  const [importPass, setImportPass] = useState('');

  // Seed Phrase state
  const [wordCount, setWordCount] = useState<12 | 24>(12);
  const [generatedPhrase, setGeneratedPhrase] = useState<{
    phrase: string;
    fingerprint: string;
    rotationCount: number;
  } | null>(null);
  const [restorePhrase, setRestorePhrase] = useState('');
  const [phrasePreview, setPhrasePreview] = useState<{
    valid: boolean;
    wordCount: number;
    publicKeyFingerprint?: string;
    error?: string;
  } | null>(null);

  const handleExportVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api.pickVaultExportPath || !api.exportPortableVault) return;
    if (exportPass.length < 10) {
      onNotice({ kind: 'error', text: 'Vault passphrase must be at least 10 characters.' });
      return;
    }
    if (exportPass !== exportPassConfirm) {
      onNotice({ kind: 'error', text: 'Passphrases do not match.' });
      return;
    }
    const dest = await api.pickVaultExportPath();
    if (!dest) return;
    setBusy('export-vault');
    try {
      const res = await api.exportPortableVault(dest, exportPass, {
        includePublishCredentials: includeCreds,
      });
      setExportPass('');
      setExportPassConfirm('');
      onNotice({
        kind: 'ok',
        text: `Encrypted Portable Recovery Vault saved to ${res.filePath} (${Math.round(res.sizeBytes / 1024)} KB). Safe to store in iCloud, Google Drive, or USB.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handlePickImportVault = async () => {
    if (!api.pickVaultImportPath || !api.inspectPortableVault) return;
    const picked = await api.pickVaultImportPath();
    if (!picked) return;
    try {
      const meta = await api.inspectPortableVault(picked);
      setImportPath(picked);
      setImportMeta(meta);
      setImportPass('');
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    }
  };

  const handleRestoreVault = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importPath || !api.restorePortableVault) return;
    if (!importPass) {
      onNotice({ kind: 'error', text: 'Enter the vault passphrase.' });
      return;
    }
    const ok = window.confirm(
      `Restore "${importMeta?.displayName || 'this persona'}" and re-seal its Ed25519 identity key into this computer's OS keychain? A safety backup of the current database will be saved first.`
    );
    if (!ok) return;
    setBusy('restore-vault');
    try {
      const res = await api.restorePortableVault(importPath, importPass, activePersonaId);
      setImportPath(null);
      setImportMeta(null);
      setImportPass('');
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Restored portable vault & re-sealed Ed25519 key (${res.publicKeyFingerprint.slice(0, 16)}…) into this machine's keychain.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handleRotateToSeed = async () => {
    if (!api.rotateKeyToSeedPhrase) return;
    const ok = window.confirm(
      `Rotate this persona's Ed25519 key to a new ${wordCount}-word deterministic recovery seed? Studio will sign a KeyRotationCertificate with your current key so friends and Hubs automatically trust the new key after you publish.`
    );
    if (!ok) return;
    setBusy('seed-rotate');
    try {
      const res = await api.rotateKeyToSeedPhrase(wordCount);
      setGeneratedPhrase({
        phrase: res.phrase,
        fingerprint: res.publicKeyFingerprint,
        rotationCount: res.rotationCount,
      });
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Rotated to a ${wordCount}-word seed-backed key! Write down your phrase below and publish your site so peers advance their pinned key.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  const handlePreviewSeed = async (value: string) => {
    setRestorePhrase(value);
    if (!api.previewSeedPhraseKey || !value.trim()) {
      setPhrasePreview(null);
      return;
    }
    const res = await api.previewSeedPhraseKey(value);
    setPhrasePreview(res);
  };

  const handleRestoreSeed = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!api.restoreKeyFromSeedPhrase || !phrasePreview?.valid) return;
    const ok = window.confirm(
      `Install the Ed25519 key derived from this ${phrasePreview.wordCount}-word recovery phrase (fingerprint ${phrasePreview.publicKeyFingerprint?.slice(0, 16)}…) into the active persona?`
    );
    if (!ok) return;
    setBusy('seed-restore');
    try {
      const res = await api.restoreKeyFromSeedPhrase(restorePhrase);
      setRestorePhrase('');
      setPhrasePreview(null);
      await onRecovered();
      onNotice({
        kind: 'ok',
        text: `Installed recovered Ed25519 key (${res.publicKeyFingerprint.slice(0, 16)}…) into this machine's keychain.`,
      });
    } catch (err) {
      onNotice({ kind: 'error', text: err instanceof Error ? err.message : String(err) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="rounded-xl bg-indigo-500/10 border border-indigo-500/30 p-4 text-xs text-indigo-200 flex items-start gap-2.5">
        <ShieldCheck className="w-4 h-4 text-indigo-300 shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-white">Protect your Ed25519 identity across machines</p>
          <p className="text-indigo-100/85 mt-0.5">
            Raw SQLite backups keep your signing key sealed to this computer&apos;s OS keychain, so they
            cannot unlock your key on a brand-new machine. Use a <strong>Portable Recovery Vault</strong>{' '}
            (passphrase-encrypted AES-256-GCM) or a <strong>12/24-word Recovery Seed Phrase</strong> to
            survive hardware failure without losing your <code>did:web</code> identity.
          </p>
        </div>
      </div>

      {/* Section 1: Portable Encrypted Recovery Vault */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <Lock className="w-4 h-4 text-emerald-400" />
            Portable Encrypted Recovery Vault (<code>.webring-vault</code>)
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Exports your persona&apos;s SQLite database + Ed25519 signing key encrypted with{' '}
            <strong>AES-256-GCM + scrypt</strong>. Safe to sync to iCloud Drive, Google Drive, OneDrive,
            or a USB stick as an opaque encrypted file.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Export Vault */}
          <form
            onSubmit={handleExportVault}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <Download className="w-3.5 h-3.5 text-emerald-400" />
              Export Portable Vault
            </h4>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Vault Passphrase (min 10 chars)</label>
              <input
                type="password"
                required
                minLength={10}
                value={exportPass}
                onChange={(e) => setExportPass(e.target.value)}
                placeholder="Choose a strong passphrase…"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
            </div>
            <div>
              <label className="block text-[11px] text-slate-400 mb-1">Confirm Passphrase</label>
              <input
                type="password"
                required
                minLength={10}
                value={exportPassConfirm}
                onChange={(e) => setExportPassConfirm(e.target.value)}
                placeholder="Re-enter passphrase…"
                className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              />
            </div>
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={includeCreds}
                onChange={(e) => setIncludeCreds(e.target.checked)}
                className="accent-indigo-500"
              />
              Also include publishing credentials (GitHub token / SFTP password)
            </label>
            <button
              type="submit"
              disabled={busy !== null}
              className="w-full px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <Download className="w-3.5 h-3.5" />
              {busy === 'export-vault' ? 'Encrypting & Exporting…' : 'Export .webring-vault'}
            </button>
          </form>

          {/* Restore Vault */}
          <form
            onSubmit={handleRestoreVault}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <Upload className="w-3.5 h-3.5 text-indigo-400" />
              Restore Portable Vault
            </h4>
            <button
              type="button"
              onClick={handlePickImportVault}
              className="w-full px-3 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 border border-slate-700 text-xs text-slate-100 font-semibold"
            >
              {importPath ? 'Choose a different .webring-vault…' : 'Select .webring-vault file…'}
            </button>

            {importMeta && (
              <div className="p-3 rounded-lg bg-slate-900 border border-slate-800 text-[11px] space-y-1 text-slate-300">
                <div>
                  <span className="text-slate-500">Persona:</span>{' '}
                  <strong className="text-white">{importMeta.displayName || importMeta.personaLabel}</strong>
                </div>
                {importMeta.did && (
                  <div className="truncate">
                    <span className="text-slate-500">DID:</span>{' '}
                    <code className="text-indigo-300">{importMeta.did}</code>
                  </div>
                )}
                <div className="truncate">
                  <span className="text-slate-500">Key:</span>{' '}
                  <code className="text-emerald-300">{importMeta.publicKeyFingerprint.slice(0, 24)}…</code>
                </div>
              </div>
            )}

            {importPath && (
              <>
                <div>
                  <label className="block text-[11px] text-slate-400 mb-1">Vault Passphrase</label>
                  <input
                    type="password"
                    required
                    value={importPass}
                    onChange={(e) => setImportPass(e.target.value)}
                    placeholder="Enter vault passphrase…"
                    className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
                  />
                </div>
                <button
                  type="submit"
                  disabled={busy !== null}
                  className="w-full px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
                >
                  <Upload className="w-3.5 h-3.5" />
                  {busy === 'restore-vault' ? 'Decrypting & Restoring…' : 'Decrypt & Restore Persona'}
                </button>
              </>
            )}
          </form>
        </div>
      </section>

      {/* Section 2: 12/24-Word Deterministic Ed25519 Seed Phrase */}
      <section className="rounded-2xl bg-slate-900 border border-slate-800 p-6 space-y-5">
        <div>
          <h3 className="text-base font-bold text-white flex items-center gap-2">
            <KeyRound className="w-4 h-4 text-amber-400" />
            12 / 24-Word Recovery Seed Phrase (Deterministic Ed25519)
          </h3>
          <p className="text-xs text-slate-400 mt-1">
            Derives your Ed25519 signing keypair deterministically from a human-readable word phrase.
            Write the words on paper — entering them on any new computer reproduces your exact signing key.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Rotate to Seed-Backed Key */}
          <div className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3">
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <RefreshCw className="w-3.5 h-3.5 text-amber-400" />
              Switch / Rotate to a Seed-Backed Key
            </h4>
            <p className="text-xs text-slate-400">
              Generates a new recovery phrase and signs a <code>KeyRotationCertificate</code> with your
              current key so friends and Hubs automatically advance their TOFU pin on your next publish.
            </p>
            <div className="flex items-center gap-2 text-xs">
              <label className="text-slate-400">Phrase length:</label>
              <select
                value={wordCount}
                onChange={(e) => setWordCount(Number(e.target.value) === 24 ? 24 : 12)}
                className="px-2.5 py-1.5 rounded-lg bg-slate-900 border border-slate-700 text-xs text-white"
              >
                <option value={12}>12 words (standard)</option>
                <option value={24}>24 words (maximum entropy)</option>
              </select>
            </div>
            <button
              type="button"
              disabled={busy !== null}
              onClick={handleRotateToSeed}
              className="w-full px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {busy === 'seed-rotate' ? 'Generating & Rotating…' : `Rotate to New ${wordCount}-Word Seed Key`}
            </button>

            {generatedPhrase && (
              <div className="p-3.5 rounded-xl bg-amber-500/10 border border-amber-500/40 space-y-2">
                <p className="text-xs font-semibold text-amber-200 flex items-center gap-1.5">
                  <AlertTriangle className="w-4 h-4 shrink-0" />
                  Write this phrase down now — Studio never stores it!
                </p>
                <pre className="p-2.5 rounded-lg bg-slate-950 border border-slate-800 text-xs font-mono text-amber-100 whitespace-pre-wrap break-words select-all">
                  {generatedPhrase.phrase}
                </pre>
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate-300">
                  <span>
                    New key: <code className="text-emerald-300">{generatedPhrase.fingerprint.slice(0, 18)}…</code>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard.writeText(generatedPhrase.phrase);
                      onNotice({ kind: 'ok', text: 'Copied recovery phrase to clipboard. Clear clipboard after saving offline!' });
                    }}
                    className="px-2.5 py-1 rounded bg-slate-800 hover:bg-slate-700 text-slate-100 inline-flex items-center gap-1"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Recover Key from Seed Phrase */}
          <form
            onSubmit={handleRestoreSeed}
            className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-3"
          >
            <h4 className="text-xs uppercase tracking-wider font-semibold text-slate-300 flex items-center gap-1.5">
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
              Recover Identity Key from Seed Phrase
            </h4>
            <p className="text-xs text-slate-400">
              On a new computer, enter your 12- or 24-word phrase to deterministically recreate your
              exact Ed25519 signing key and seal it into this machine&apos;s keychain.
            </p>
            <textarea
              rows={3}
              value={restorePhrase}
              onChange={(e) => void handlePreviewSeed(e.target.value)}
              placeholder="Enter your 12 or 24 recovery words separated by spaces…"
              className="w-full px-3 py-2 rounded-lg bg-slate-900 border border-slate-700 text-xs font-mono text-white"
            />
            {phrasePreview && (
              <div
                className={`p-2.5 rounded-lg text-[11px] border ${
                  phrasePreview.valid
                    ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-200'
                    : 'bg-rose-500/10 border-rose-500/30 text-rose-200'
                }`}
              >
                {phrasePreview.valid ? (
                  <>
                    Valid {phrasePreview.wordCount}-word phrase · Derived key fingerprint:{' '}
                    <code>{phrasePreview.publicKeyFingerprint?.slice(0, 24)}…</code>
                  </>
                ) : (
                  phrasePreview.error
                )}
              </div>
            )}
            <button
              type="submit"
              disabled={busy !== null || !phrasePreview?.valid}
              className="w-full px-4 py-2 rounded-lg bg-indigo-600 hover:bg-indigo-500 text-white font-semibold text-xs inline-flex items-center justify-center gap-1.5 disabled:opacity-50"
            >
              <KeyRound className="w-3.5 h-3.5" />
              {busy === 'seed-restore' ? 'Installing Key…' : 'Restore Ed25519 Key from Phrase'}
            </button>
          </form>
        </div>
      </section>
    </div>
  );
};
