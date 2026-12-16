import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, ShieldAlert } from 'lucide-react';
import {
  ackEmergencyBroadcast,
  closeEmergencyBroadcast,
  formatDateTime,
} from '../lib/portalStore';
import type { EmergencyBroadcast, PortalUser } from '../types/portal';
import { AttachmentList } from './AttachmentField';

interface EmergencyBannerProps {
  emergencies: EmergencyBroadcast[];
  currentUser: PortalUser;
  onUpdated: () => void;
}

export const EmergencyBanner: React.FC<EmergencyBannerProps> = ({
  emergencies,
  currentUser,
  onUpdated,
}) => {
  const [busyId, setBusyId] = useState<string | null>(null);
  const activeList = emergencies.filter((e) => e.status === 'aktif');
  if (activeList.length === 0) return null;

  const canClose =
    currentUser.scope === 'top_executive' || currentUser.unit_slug === 'guvenlik-ve-kriz';

  const handleAck = async (id: string) => {
    setBusyId(id);
    try {
      await ackEmergencyBroadcast(currentUser, id);
      onUpdated();
    } finally {
      setBusyId(null);
    }
  };

  const handleClose = async (id: string) => {
    setBusyId(id);
    try {
      await closeEmergencyBroadcast(currentUser, id);
      onUpdated();
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-3 mb-6">
      {activeList.map((item) => (
        <div
          key={item.id}
          role="alert"
          className="rounded-xl border border-rose-500/60 bg-[#1B0B10] p-5 shadow-lg"
        >
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex items-start gap-3 min-w-0 flex-1">
              <div className="p-2 rounded-lg bg-rose-950/80 border border-rose-500/40 text-rose-300 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2 text-xs text-rose-300 mb-1">
                  <span className="font-semibold tracking-wider">ACİL DURUM BİLDİRİSİ</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{formatDateTime(item.published_at)}</span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {item.sender_name} ({item.sender_title})
                  </span>
                </div>
                <h3 className="font-serif text-xl font-semibold text-white">{item.title}</h3>
                <p className="text-sm text-rose-100 mt-1.5 whitespace-pre-wrap leading-relaxed">
                  {item.body_text}
                </p>
                <AttachmentList attachments={item.attachments} />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {!item.is_read_by_me ? (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleAck(item.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border border-rose-400/50 bg-rose-900/60 text-rose-100 hover:bg-rose-800/80 transition-colors whitespace-nowrap cursor-pointer"
                >
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Okundu Onayla</span>
                </button>
              ) : (
                <span className="inline-flex items-center gap-1.5 px-3 py-2 text-xs text-emerald-300">
                  <CheckCircle2 className="w-3.5 h-3.5" />
                  <span>Okundu</span>
                </span>
              )}

              {canClose && (
                <button
                  type="button"
                  disabled={busyId === item.id}
                  onClick={() => handleClose(item.id)}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-[#C4C9D4]/45 bg-[#0B090E] text-white hover:bg-[#17131E] hover:border-white transition-colors whitespace-nowrap cursor-pointer"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  <span>Bildiriyi Sona Erdir</span>
                </button>
              )}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
};
