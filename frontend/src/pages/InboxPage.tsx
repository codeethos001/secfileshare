import React, { useState, useEffect } from 'react';
import { Link } from 'react-router-dom';
import {
  Inbox,
  Key,
  Download,
  RefreshCw,
  HardDrive,
  User,
  AlertCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { InboxItem } from '../types';

export const InboxPage: React.FC = () => {
  const [items, setItems] = useState<InboxItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setLoading(true);
    setError(null);
    api.getInbox()
      .then(setItems)
      .catch(err => setError(err.message || 'Failed to load inbox.'))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  const formatBytes = (bytes: number) => {
    if (bytes === 0) return '0 B';
    const k = 1024;
    const sizes = ['B', 'KB', 'MB', 'GB'];
    const i = Math.floor(Math.log(bytes) / Math.log(k));
    return `${(bytes / Math.pow(k, i)).toFixed(1)} ${sizes[i]}`;
  };

  const formatDate = (iso: string) =>
    new Date(iso).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
            <Inbox className="w-6 h-6 text-cyan-400" />
            Encrypted Inbox
          </h1>
          <p className="text-xs text-slate-400 mt-1">
            Files shared with you using asymmetric encryption (ECDH P-256). No key ever appeared in a URL.
          </p>
        </div>
        <button
          onClick={load}
          disabled={loading}
          className="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold flex items-center gap-2 transition"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="p-4 rounded-xl bg-red-950/40 border border-red-800 text-red-300 text-xs flex items-center gap-3">
          <AlertCircle className="w-5 h-5 shrink-0 text-red-400" />
          <span>{error}</span>
        </div>
      )}

      {loading ? (
        <div className="py-16 flex flex-col items-center gap-3">
          <div className="w-8 h-8 border-2 border-cyan-400 border-t-transparent rounded-full animate-spin" />
          <p className="text-xs text-slate-400">Loading inbox…</p>
        </div>
      ) : items.length === 0 ? (
        <div className="py-16 text-center space-y-3">
          <div className="w-16 h-16 rounded-2xl bg-slate-800 flex items-center justify-center mx-auto">
            <Inbox className="w-8 h-8 text-slate-600" />
          </div>
          <p className="text-sm font-semibold text-slate-400">No encrypted files yet</p>
          <p className="text-xs text-slate-600 max-w-xs mx-auto">
            When someone shares a file with you using <strong className="text-slate-500">Asymmetric</strong> mode, it will appear here.
            Make sure you have published your keypair in <Link to="/settings" className="text-cyan-400 underline">Security Settings</Link>.
          </p>
        </div>
      ) : (
        <div className="space-y-3">
          {items.map(item => (
            <div
              key={item.envelope_id}
              className="p-5 rounded-2xl bg-navy-900 border border-slate-800 hover:border-cyan-800/50 transition space-y-3"
            >
              <div className="flex items-start justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <Key className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span className="text-sm font-bold text-white font-mono text-ellipsis overflow-hidden max-w-xs">
                      {item.file_id}
                    </span>
                  </div>
                  <div className="flex items-center gap-2 text-xs text-slate-400">
                    <User className="w-3.5 h-3.5" />
                    From: <span className="font-semibold text-slate-200">{item.sender_name}</span>
                  </div>
                </div>

                <Link
                  to={item.share_id ? `/s/${item.share_id}` : '#'}
                  className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs transition shadow-lg shadow-emerald-500/20"
                >
                  <Download className="w-3.5 h-3.5" />
                  Decrypt & Download
                </Link>
              </div>

              <div className="grid grid-cols-3 gap-3 text-xs">
                <div className="p-2.5 rounded-lg bg-navy-950 border border-slate-800 space-y-0.5">
                  <span className="text-slate-500 block">Ciphertext Size</span>
                  <span className="font-mono text-slate-200 flex items-center gap-1">
                    <HardDrive className="w-3 h-3 text-slate-500" />
                    {formatBytes(item.ciphertext_size)}
                  </span>
                </div>
                <div className="p-2.5 rounded-lg bg-navy-950 border border-slate-800 space-y-0.5">
                  <span className="text-slate-500 block">Chunks</span>
                  <span className="font-mono text-slate-200">{item.chunk_count}</span>
                </div>
                <div className="p-2.5 rounded-lg bg-navy-950 border border-slate-800 space-y-0.5">
                  <span className="text-slate-500 block">Received</span>
                  <span className="font-mono text-slate-200">{formatDate(item.created_at)}</span>
                </div>
              </div>

              <div className="text-[11px] text-slate-500 font-mono bg-navy-950 rounded-lg px-3 py-2 border border-slate-800 truncate">
                Key envelope: {item.encapsulated_key.slice(0, 32)}…
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
