import React, { useState, useEffect } from 'react';
import {
  Settings,
  Key,
  Lock,
  User,
  CheckCircle2,
  AlertTriangle,
  RefreshCw,
  ShieldCheck,
  Eye,
  EyeOff,
  AlertCircle,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth';
import { generateAndPackVault } from '../lib/key-management';
import { api } from '../lib/api';

export const SettingsPage: React.FC = () => {
  const { user } = useAuth();

  // Key vault state
  const [hasKeypair, setHasKeypair] = useState(user?.has_keypair ?? false);
  const [passphrase, setPassphrase] = useState('');
  const [passphraseConfirm, setPassphraseConfirm] = useState('');
  const [showPassphrase, setShowPassphrase] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [keySuccess, setKeySuccess] = useState('');
  const [keyError, setKeyError] = useState('');
  const [pubKeyPreview, setPubKeyPreview] = useState('');

  useEffect(() => {
    // Load current key status
    if (!user?.has_keypair) return;
    api.getMyKeyVault()
      .then(v => setPubKeyPreview(v.public_key.slice(0, 40) + '…'))
      .catch(() => {/* not yet published */});
  }, [user]);

  const handleGenerateKeypair = async () => {
    setKeyError('');
    setKeySuccess('');

    if (!passphrase) {
      setKeyError('Enter a vault passphrase first. It protects your private key.');
      return;
    }
    if (passphrase !== passphraseConfirm) {
      setKeyError('Passphrases do not match.');
      return;
    }
    if (passphrase.length < 10) {
      setKeyError('Passphrase must be at least 10 characters.');
      return;
    }
    if (!window.isSecureContext || !window.crypto?.subtle) {
      setKeyError('Secure context required (HTTPS or localhost). Cannot use Web Crypto API.');
      return;
    }

    setGenerating(true);
    try {
      // 1. Generate P-256 keypair, encrypt private key with passphrase
      const vault = await generateAndPackVault(passphrase);

      // 2. Publish public key + encrypted vault to backend
      await api.publishKeyVault({
        public_key: vault.publicKey,
        encrypted_private_key: vault.encryptedPrivateKey,
        salt: vault.salt,
        nonce: vault.nonce,
        key_version: vault.version,
      });

      setHasKeypair(true);
      setPubKeyPreview(vault.publicKey.slice(0, 40) + '…');
      setKeySuccess('P-256 keypair generated and published successfully! Your private key vault is encrypted server-side with your passphrase via PBKDF2-SHA256 (200 000 iters) + AES-256-GCM. The server cannot read it.');
      setPassphrase('');
      setPassphraseConfirm('');
    } catch (err: any) {
      setKeyError(err.message || 'Key generation failed.');
    } finally {
      setGenerating(false);
    }
  };

  return (
    <div className="max-w-4xl space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-white">Security Settings</h1>
        <p className="text-xs text-slate-400">
          Manage your identity keypair. Required for receiving files via asymmetric encryption.
        </p>
      </div>

      {/* Account Info */}
      <div className="p-6 rounded-2xl bg-navy-900 border border-slate-800 space-y-4">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <User className="w-4 h-4 text-cyan-400" />
          Account Profile
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
          <div className="p-3 rounded-xl bg-navy-950 border border-slate-800">
            <span className="text-slate-500 block mb-1">Display Name</span>
            <span className="font-semibold text-slate-200">{user?.name}</span>
          </div>
          <div className="p-3 rounded-xl bg-navy-950 border border-slate-800">
            <span className="text-slate-500 block mb-1">Email Address</span>
            <span className="font-semibold text-slate-200">{user?.email}</span>
          </div>
          <div className="p-3 rounded-xl bg-navy-950 border border-slate-800">
            <span className="text-slate-500 block mb-1">Account UUID</span>
            <span className="font-mono text-cyan-400">{user?.id}</span>
          </div>
          <div className="p-3 rounded-xl bg-navy-950 border border-slate-800">
            <span className="text-slate-500 block mb-1">Password Protection</span>
            <span className="font-mono text-emerald-400">Argon2id (64 MiB, 3 iters)</span>
          </div>
        </div>
      </div>

      {/* Asymmetric Key Management */}
      <div className="p-6 rounded-2xl bg-navy-900 border border-slate-800 space-y-5">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Key className="w-4 h-4 text-cyan-400" />
              Identity Keypair (ECDH P-256)
            </h2>
            <p className="text-xs text-slate-400 mt-1 leading-relaxed max-w-lg">
              Required to <strong className="text-slate-300">receive files</strong> from other users.
              Works like PGP — senders encrypt the AES file key with <em>your public key</em>.
              Only you can decrypt it using your private key, which never leaves your vault unencrypted.
            </p>
          </div>
          {hasKeypair && (
            <span className="shrink-0 inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-[11px] font-semibold">
              <CheckCircle2 className="w-3.5 h-3.5" />
              Keypair Active
            </span>
          )}
        </div>

        {/* How it works */}
        <div className="p-4 rounded-xl bg-cyan-950/20 border border-cyan-900/40 text-xs text-slate-400 space-y-1.5">
          <p className="font-semibold text-cyan-400 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" />
            How asymmetric file sharing works
          </p>
          <ol className="list-decimal list-inside space-y-1 pl-1">
            <li>You generate a keypair here. <strong className="text-slate-300">Public key</strong> is published to the server. <strong className="text-slate-300">Private key</strong> is encrypted with your passphrase using PBKDF2 + AES-GCM and stored server-side.</li>
            <li>When Alice shares a file with you, her browser encrypts the AES file key using <strong className="text-slate-300">your public key</strong> (ECDH key-agreement + AES-KW).</li>
            <li>You open your inbox, enter your passphrase — your private key is decrypted <em>in your browser</em> and used to unwrap the AES file key.</li>
            <li>The file decrypts locally. <strong className="text-slate-300">The server never sees the file key or plaintext.</strong></li>
          </ol>
        </div>

        {hasKeypair && pubKeyPreview && (
          <div className="p-3 rounded-xl bg-navy-950 border border-slate-800">
            <span className="text-xs text-slate-500 block mb-1">Published Public Key (SPKI, truncated)</span>
            <span className="font-mono text-xs text-cyan-300 break-all">{pubKeyPreview}</span>
          </div>
        )}

        {/* Keypair generation form */}
        <div className="space-y-3 pt-1">
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">
              {hasKeypair ? 'New Vault Passphrase (re-generate)' : 'Vault Passphrase'}
            </label>
            <p className="text-[11px] text-slate-500">
              Protects your private key. Must be strong. <strong className="text-amber-400">If you forget it, you lose access to files shared with you.</strong>
            </p>
            <div className="relative">
              <input
                type={showPassphrase ? 'text' : 'password'}
                value={passphrase}
                onChange={e => setPassphrase(e.target.value)}
                placeholder="Enter a strong passphrase (min 10 chars)…"
                className="w-full px-3 py-2.5 pr-10 rounded-xl bg-navy-950 border border-slate-800 focus:border-cyan-500 text-xs text-white outline-none font-mono"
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

          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-slate-300">Confirm Passphrase</label>
            <input
              type={showPassphrase ? 'text' : 'password'}
              value={passphraseConfirm}
              onChange={e => setPassphraseConfirm(e.target.value)}
              placeholder="Repeat passphrase…"
              className="w-full px-3 py-2.5 rounded-xl bg-navy-950 border border-slate-800 focus:border-cyan-500 text-xs text-white outline-none font-mono"
            />
          </div>

          {keyError && (
            <div className="p-3 rounded-xl bg-red-950/40 border border-red-800 text-red-300 text-xs flex items-start gap-2">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-400" />
              <span>{keyError}</span>
            </div>
          )}

          {keySuccess && (
            <div className="p-3 rounded-xl bg-emerald-950/30 border border-emerald-800/60 text-emerald-300 text-xs flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-400" />
              <span>{keySuccess}</span>
            </div>
          )}

          {hasKeypair && !keySuccess && (
            <div className="p-3 rounded-xl bg-amber-950/30 border border-amber-800/40 text-amber-300 text-xs flex items-start gap-2">
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
              <span>
                Re-generating replaces your existing keypair. Files shared with your old public key
                will <strong>no longer be decryptable</strong> unless senders re-encrypt.
              </span>
            </div>
          )}

          <button
            type="button"
            onClick={handleGenerateKeypair}
            disabled={generating}
            className="w-full py-2.5 rounded-xl bg-cyan-400 hover:bg-cyan-300 disabled:opacity-50 text-slate-950 font-bold text-xs transition flex items-center justify-center gap-2 shadow-lg shadow-cyan-500/20"
          >
            {generating ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin" />
                Generating keypair…
              </>
            ) : (
              <>
                <Lock className="w-4 h-4" />
                {hasKeypair ? 'Re-generate Keypair & Publish' : 'Generate Keypair & Publish'}
              </>
            )}
          </button>
        </div>
      </div>

      {/* Quick reference */}
      <div className="p-5 rounded-2xl bg-navy-900 border border-slate-800 space-y-2">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <Settings className="w-4 h-4 text-cyan-400" />
          Cryptographic Parameters
        </h2>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
          {[
            ['File Encryption', 'AES-256-GCM (authenticated)'],
            ['Key Agreement', 'ECDH P-256'],
            ['Key Derivation', 'HKDF-SHA256'],
            ['File-Key Wrapping', 'AES-KW (RFC 3394)'],
            ['Vault Protection', 'PBKDF2-SHA256 (200 k iters)'],
            ['Login Hashing', 'Argon2id (64 MiB, 3 iters)'],
          ].map(([label, value]) => (
            <div key={label} className="p-3 rounded-xl bg-navy-950 border border-slate-800">
              <span className="text-slate-500 block mb-0.5">{label}</span>
              <span className="font-mono text-cyan-300">{value}</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};
