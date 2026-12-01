import React, { useState, useEffect } from 'react';
import { useParams } from 'react-router-dom';
import {
  ShieldCheck,
  Lock,
  Download,
  AlertCircle,
  CheckCircle2,
  FileCheck,
  RefreshCw,
  Key,
  Eye,
  EyeOff,
} from 'lucide-react';
import { api } from '../lib/api';
import { useAuth } from '../hooks/useAuth';
import { PublicShareInfo, InboxItem } from '../types';
import { unlockPrivateKey, unwrapFileKey } from '../lib/key-management';

export const DownloadPage: React.FC = () => {
  const { shareId } = useParams<{ shareId: string }>();
  const { user } = useAuth();

  const [shareInfo, setShareInfo] = useState<PublicShareInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // LINK mode
  const [secretKeyBase64, setSecretKeyBase64] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState<string>('');

  // RECIPIENT mode
  const [inboxItem, setInboxItem] = useState<InboxItem | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [inboxLoading, setInboxLoading] = useState(false);

  // Download progress
  const [decrypting, setDecrypting] = useState(false);
  const [progress, setProgress] = useState(0);
  const [statusMessage, setStatusMessage] = useState('');
  const [decryptedManifest, setDecryptedManifest] = useState<{
    filename: string;
    mime_type: string;
    file_size: number;
  } | null>(null);
  const [tamperedChunk, setTamperedChunk] = useState<number | null>(null);

  useEffect(() => {
    // Extract #k= key from URL fragment (LINK mode only)
    const hash = window.location.hash;
    if (hash && hash.includes('k=')) {
      const match = hash.match(/k=([^&]+)/);
      if (match && match[1]) {
        setSecretKeyBase64(match[1]);
      }
      // Scrub key from browser address bar immediately
      window.history.replaceState(null, '', window.location.pathname);
    }

    // Fetch public share metadata
    if (!shareId) return;
    api.getPublicShare(shareId)
      .then(info => {
        setShareInfo(info);
        setLoading(false);
      })
      .catch(err => {
        setError(err.message || 'Share not found or expired');
        setLoading(false);
      });
  }, [shareId]);

  // Once we know share type is RECIPIENT and user is logged in, fetch their inbox item
  useEffect(() => {
    if (!shareInfo || shareInfo.share_type !== 'RECIPIENT' || !user) return;
    setInboxLoading(true);
    api.getInbox()
      .then(items => {
        const match = items.find(item => item.file_id === shareInfo.file_id);
        if (match) {
          setInboxItem(match);
        } else {
          setError('No key envelope found for this share in your inbox. This file may not have been shared with you, or you are not logged in as the correct recipient.');
        }
      })
      .catch(err => setError(err.message || 'Failed to load inbox.'))
      .finally(() => setInboxLoading(false));
  }, [shareInfo, user]);

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  /**
   * Shared decryption core — downloads and decrypts all chunks given a raw 32-byte AES key.
   */
  const decryptAndSave = async (rawKeyBytes: Uint8Array) => {
    if (!shareId || !shareInfo) return;

    setDecrypting(true);
    setError(null);
    setProgress(0);
    setTamperedChunk(null);

    try {
      // 1. Import AES-GCM key
      setStatusMessage('Importing AES-256-GCM decryption key…');
      const cryptoKey = await window.crypto.subtle.importKey(
        'raw',
        rawKeyBytes,
        { name: 'AES-GCM' },
        false,
        ['decrypt']
      );

      // 2. Start authorised download session
      setStatusMessage('Requesting authorised download session from server…');
      const sessionRes = await api.startDownloadSession(shareId);
      const sessionToken = sessionRes.download_session_token;
      const totalChunks = sessionRes.chunk_count;
      // Use file_id from session response for correct AAD (matches upload AAD)
      const fileId = sessionRes.file_id;

      const ivPrefixBytes = new Uint8Array(
        sessionRes.iv_prefix.match(/.{1,2}/g)!.map(byte => parseInt(byte, 16))
      );

      const buildIV = (index: number) => {
        const iv = new Uint8Array(12);
        iv.set(ivPrefixBytes, 0);
        new DataView(iv.buffer).setUint32(8, index, false);
        return iv;
      };

      const buildAAD = (index: number) => {
        const aadObj = { v: 1, file_id: fileId, chunk_index: index, total_chunks: totalChunks };
        return new TextEncoder().encode(JSON.stringify(aadObj));
      };

      // 3. Download & decrypt Chunk 0 (manifest)
      setStatusMessage('Downloading & authenticating metadata manifest (Chunk 0)…');
      setProgress(15);
      const manifestCiphertext = await api.fetchCiphertextChunk(sessionToken, 0);

      let manifestPlaintext: ArrayBuffer;
      try {
        manifestPlaintext = await window.crypto.subtle.decrypt(
          { name: 'AES-GCM', iv: buildIV(0), additionalData: buildAAD(0) },
          cryptoKey,
          manifestCiphertext
        );
      } catch {
        throw new Error(
          'Integrity verification FAILED for Chunk 0! ' +
          'Either the decryption key is incorrect or the ciphertext has been tampered with.'
        );
      }

      const manifest = JSON.parse(new TextDecoder().decode(manifestPlaintext));
      setDecryptedManifest(manifest);

      const dataChunksCount = totalChunks - 1;
      const decryptedParts: BlobPart[] = [];

      // 4. Download & decrypt data chunks
      for (let i = 1; i <= dataChunksCount; i++) {
        setStatusMessage(`Downloading & decrypting chunk ${i} of ${dataChunksCount}…`);
        const chunkCiphertext = await api.fetchCiphertextChunk(sessionToken, i);

        let chunkPlaintext: ArrayBuffer;
        try {
          chunkPlaintext = await window.crypto.subtle.decrypt(
            { name: 'AES-GCM', iv: buildIV(i), additionalData: buildAAD(i) },
            cryptoKey,
            chunkCiphertext
          );
        } catch {
          setTamperedChunk(i);
          throw new Error(
            `Cryptographic authentication FAILED on Chunk ${i}! ` +
            'Tampering or data corruption detected. File is not safe to use.'
          );
        }

        decryptedParts.push(chunkPlaintext);
        setProgress(20 + Math.floor((i / dataChunksCount) * 75));
      }

      // 5. Assemble and trigger browser download
      setStatusMessage('File authenticated and verified. Initiating download…');
      setProgress(100);

      const finalBlob = new Blob(decryptedParts, {
        type: manifest.mime_type || 'application/octet-stream',
      });
      const downloadUrl = window.URL.createObjectURL(finalBlob);
      const link = document.createElement('a');
      link.href = downloadUrl;
      link.download = manifest.filename || 'secure_download';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      window.URL.revokeObjectURL(downloadUrl);

      setStatusMessage('Decryption complete — file verified and downloaded!');
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Decryption failed.');
    } finally {
      setDecrypting(false);
    }
  };

  // ── LINK mode handler ──────────────────────────────────────────────────────
  const handleLinkDecrypt = async () => {
    const keyStr = secretKeyBase64 || keyInput.trim();
    if (!keyStr) {
      setError('Decryption key is missing. Paste the secret key from the URL fragment.');
      return;
    }

    const paddedKey = keyStr.replace(/-/g, '+').replace(/_/g, '/');
    const binaryString = atob(paddedKey);
    const keyBytes = new Uint8Array(binaryString.length);
    for (let i = 0; i < binaryString.length; i++) keyBytes[i] = binaryString.charCodeAt(i);

    await decryptAndSave(keyBytes);
  };

  // ── RECIPIENT mode handler ─────────────────────────────────────────────────
  const handleRecipientDecrypt = async () => {
    if (!inboxItem) return;
    if (!passphrase.trim()) {
      setError('Enter your vault passphrase to unlock your private key.');
      return;
    }
    if (!window.isSecureContext || !window.crypto?.subtle) {
      setError('Secure context (HTTPS or localhost) required for Web Crypto API.');
      return;
    }

    setDecrypting(true);
    setError(null);
    try {
      // 1. Fetch own key vault (encrypted private key)
      setStatusMessage('Fetching your encrypted key vault from server…');
      const vault = await api.getMyKeyVault();

      // 2. Decrypt private key with passphrase
      setStatusMessage('Decrypting private key vault with your passphrase…');
      const privateKey = await unlockPrivateKey(
        {
          publicKey: vault.public_key,
          encryptedPrivateKey: vault.encrypted_private_key,
          salt: vault.salt,
          nonce: vault.nonce,
          version: vault.key_version,
        },
        passphrase
      );

      // 3. Unwrap AES file key using ECDH + HKDF + AES-KW
      setStatusMessage('Recovering AES file key via ECDH key-agreement…');
      const rawKeyBytes = await unwrapFileKey(
        privateKey,
        inboxItem.encapsulated_key,
        inboxItem.encrypted_key
      );

      // 4. Use recovered key to decrypt file
      await decryptAndSave(rawKeyBytes);
    } catch (err: any) {
      console.error(err);
      setError(err.message || 'Decryption failed.');
      setDecrypting(false);
    }
    // decryptAndSave sets decrypting=false in its finally
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-[calc(100vh-4rem)] flex items-center justify-center px-4 py-12">
      <div className="max-w-xl w-full p-8 rounded-2xl bg-navy-900 border border-slate-800 shadow-2xl space-y-6">

        {/* Header */}
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-cyan-400 mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <h1 className="text-2xl font-bold text-white tracking-tight">Zero-Knowledge Download</h1>
          <p className="text-xs text-slate-400">
            {shareInfo?.share_type === 'RECIPIENT'
              ? 'File key was encrypted with your public key — only you can decrypt it.'
              : 'Files are authenticated and decrypted directly in your browser.'}
          </p>
        </div>

        {/* Error */}
        {error && (
          <div className="p-4 rounded-xl bg-red-950/40 border border-red-800 text-red-300 text-xs flex items-start gap-3">
            <AlertCircle className="w-5 h-5 shrink-0 text-red-400 mt-0.5" />
            <div>
              <p className="font-semibold text-red-200">Security Alert</p>
              <p className="mt-0.5 leading-relaxed">{error}</p>
              {tamperedChunk !== null && (
                <p className="mt-1 text-amber-300 font-semibold">Tampered chunk: #{tamperedChunk}</p>
              )}
            </div>
          </div>
        )}

        {loading ? (
          <div className="py-12 flex flex-col items-center gap-3">
            <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-mono text-slate-400">Verifying share token with backend…</p>
          </div>
        ) : shareInfo ? (
          <div className="space-y-6">
            {/* Share metadata card */}
            <div className="p-4 rounded-xl bg-navy-950 border border-slate-800 space-y-3">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Share Type</span>
                <span className={`font-mono font-semibold ${shareInfo.share_type === 'RECIPIENT' ? 'text-emerald-400' : 'text-cyan-400'}`}>
                  {shareInfo.share_type === 'RECIPIENT' ? '🔑 Asymmetric (ECDH)' : '🔗 Link (#k=…)'}
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Security Suite</span>
                <span className="font-mono text-cyan-400">{shareInfo.crypto_version}</span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Ciphertext Payload</span>
                <span className="font-mono text-slate-200">
                  {formatBytes(shareInfo.ciphertext_size)} ({shareInfo.chunk_count} chunks)
                </span>
              </div>
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Transfer Security</span>
                <span className="inline-flex items-center gap-1 text-emerald-400 font-medium">
                  <ShieldCheck className="w-3.5 h-3.5" />
                  AES-256-GCM Authenticated
                </span>
              </div>
            </div>

            {/* Decrypted manifest preview */}
            {decryptedManifest && (
              <div className="p-4 rounded-xl bg-cyan-950/20 border border-cyan-800/60 space-y-2">
                <div className="flex items-center gap-2 text-cyan-400 text-xs font-semibold">
                  <FileCheck className="w-4 h-4" />
                  <span>Decrypted Metadata (Integrity Verified)</span>
                </div>
                <p className="text-sm font-bold text-white">{decryptedManifest.filename}</p>
                <p className="text-xs text-slate-400 font-mono">
                  {formatBytes(decryptedManifest.file_size)} • {decryptedManifest.mime_type}
                </p>
              </div>
            )}

            {/* Progress bar */}
            {decrypting && (
              <div className="space-y-2">
                <div className="flex justify-between text-xs font-mono">
                  <span className="text-slate-300 flex items-center gap-1.5">
                    <RefreshCw className="w-3.5 h-3.5 text-cyan-400 animate-spin" />
                    {statusMessage}
                  </span>
                  <span className="text-cyan-400">{progress}%</span>
                </div>
                <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                  <div
                    className="bg-cyan-400 h-2 rounded-full transition-all duration-300"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* ── LINK mode ── */}
            {shareInfo.share_type === 'LINK' && (
              <>
                {!secretKeyBase64 && (
                  <div className="space-y-2">
                    <label className="text-xs font-semibold text-slate-300">
                      Enter Secret Decryption Key:
                    </label>
                    <input
                      type="text"
                      value={keyInput}
                      onChange={e => setKeyInput(e.target.value)}
                      placeholder="Paste URL fragment secret key here…"
                      className="w-full px-3 py-2.5 rounded-xl bg-navy-950 border border-slate-800 focus:border-cyan-500 font-mono text-xs text-cyan-300 outline-none"
                    />
                  </div>
                )}
                {secretKeyBase64 && (
                  <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-800/40 text-emerald-300 text-xs flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400" />
                    Key extracted from URL fragment and scrubbed from address bar.
                  </div>
                )}
                <button
                  onClick={handleLinkDecrypt}
                  disabled={decrypting}
                  className="w-full py-3.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-slate-950 font-bold text-sm transition shadow-lg shadow-cyan-500/20 flex items-center justify-center gap-2"
                >
                  {decrypting ? (
                    <><RefreshCw className="w-4 h-4 animate-spin" /> Authenticating & Decrypting…</>
                  ) : (
                    <><Download className="w-4 h-4" /> Decrypt & Download Original File</>
                  )}
                </button>
              </>
            )}

            {/* ── RECIPIENT mode ── */}
            {shareInfo.share_type === 'RECIPIENT' && (
              <>
                {!user ? (
                  <div className="p-4 rounded-xl bg-amber-950/30 border border-amber-800/40 text-amber-300 text-xs space-y-2">
                    <p className="font-semibold flex items-center gap-2">
                      <Key className="w-4 h-4" /> Login required
                    </p>
                    <p>
                      This file was shared using asymmetric encryption. You must log in as
                      the designated recipient to access your private key vault and decrypt it.
                    </p>
                    <a
                      href={`/login?next=${encodeURIComponent(window.location.pathname)}`}
                      className="inline-block mt-1 px-4 py-2 rounded-lg bg-cyan-400 text-slate-950 font-bold text-xs"
                    >
                      Log in
                    </a>
                  </div>
                ) : inboxLoading ? (
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <RefreshCw className="w-4 h-4 animate-spin text-cyan-400" />
                    Loading your key envelope from inbox…
                  </div>
                ) : inboxItem ? (
                  <>
                    <div className="p-3 rounded-xl bg-emerald-950/20 border border-emerald-800/40 text-emerald-300 text-xs space-y-1">
                      <p className="font-semibold flex items-center gap-2">
                        <Key className="w-4 h-4" /> Key envelope found in your inbox
                      </p>
                      <p className="text-emerald-400/70">
                        Shared by: <span className="text-emerald-300 font-semibold">{inboxItem.sender_name}</span>.
                        Enter your vault passphrase to unlock your private key and recover the AES file key.
                      </p>
                    </div>

                    <div className="space-y-1.5">
                      <label className="text-xs font-semibold text-slate-300">
                        Your Vault Passphrase
                      </label>
                      <div className="relative">
                        <input
                          type={showPassphrase ? 'text' : 'password'}
                          value={passphrase}
                          onChange={e => setPassphrase(e.target.value)}
                          onKeyDown={e => { if (e.key === 'Enter') handleRecipientDecrypt(); }}
                          placeholder="Passphrase you set in Security Settings…"
                          className="w-full px-3 py-2.5 pr-10 rounded-xl bg-navy-950 border border-slate-800 focus:border-cyan-500 font-mono text-xs text-white outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassphrase(v => !v)}
                          className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-500 hover:text-slate-300"
                        >
                          {showPassphrase ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                      </div>
                    </div>

                    <button
                      onClick={handleRecipientDecrypt}
                      disabled={decrypting}
                      className="w-full py-3.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-slate-950 font-bold text-sm transition shadow-lg shadow-emerald-500/20 flex items-center justify-center gap-2"
                    >
                      {decrypting ? (
                        <><RefreshCw className="w-4 h-4 animate-spin" /> Unlocking vault & decrypting…</>
                      ) : (
                        <><Key className="w-4 h-4" /> Unlock & Decrypt File</>
                      )}
                    </button>
                  </>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
};
