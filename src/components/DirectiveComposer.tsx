import React, { useState } from 'react';
import { Send } from 'lucide-react';
import { sendDirectives } from '../lib/portalStore';
import type { Council, FileAttachment, PortalUser, Unit } from '../types/portal';
import { AttachmentUploader } from './AttachmentField';

interface DirectiveComposerProps {
  currentUser: PortalUser;
  councils: Council[];
  units: Unit[];
  onSent?: () => void;
}

export const DirectiveComposer: React.FC<DirectiveComposerProps> = ({
  currentUser,
  councils,
  units,
  onSent,
}) => {
  const [targetType, setTargetType] = useState<'council' | 'unit'>('council');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [multiMode, setMultiMode] = useState(false);
  const [title, setTitle] = useState('');
  const [bodyText, setBodyText] = useState('');
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const toggleTarget = (id: string) => {
    if (!multiMode) {
      setSelectedIds([id]);
      return;
    }
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    if (selectedIds.length === 0) {
      setFeedback({ type: 'err', text: 'Lütfen en az bir hedef seçin.' });
      return;
    }
    setSubmitting(true);
    try {
      const count = await sendDirectives(currentUser, councils, units, {
        target_type: targetType,
        target_ids: selectedIds,
        title,
        body_text: bodyText,
        attachment_ids: attachments.map((a) => a.id),
      });
      setTitle('');
      setBodyText('');
      setAttachments([]);
      setSelectedIds([]);
      setFeedback({
        type: 'ok',
        text: `${count} hedefe talimat başarıyla iletildi ve Yüksek Konsey kayıtlarına işlendi.`,
      });
      onSent?.();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Talimat gönderilemedi.',
      });
    } finally {
      setSubmitting(false);
    }
  };

  const targets =
    targetType === 'council'
      ? councils.map((c) => ({ id: c.id, label: c.name, sub: c.chair_role_title }))
      : units.map((u) => ({ id: u.id, label: u.name, sub: u.council_name || '' }));

  return (
    <form
      onSubmit={handleSubmit}
      className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-6 space-y-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#C4C9D4]/20 pb-4">
        <div>
          <h3 className="font-serif text-xl font-semibold text-white">Talimat Gönder</h3>
          <p className="text-xs text-[#B8BDC7] mt-0.5">
            Seçilen kurul veya birimin Gelen Talimatlar alanına doğrudan teslim edilir.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-[#070609] border border-[#C4C9D4]/25">
          <button
            type="button"
            onClick={() => {
              setTargetType('council');
              setSelectedIds([]);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              targetType === 'council'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'text-[#B8BDC7] hover:text-white'
            }`}
          >
            Kurul Başkanına Talimat
          </button>
          <button
            type="button"
            onClick={() => {
              setTargetType('unit');
              setSelectedIds([]);
            }}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              targetType === 'unit'
                ? 'bg-[#EAECEF] text-[#09080C] font-semibold'
                : 'text-[#B8BDC7] hover:text-white'
            }`}
          >
            Birim Başkanına Talimat
          </button>
        </div>
      </div>

      <div className="space-y-2">
        <div className="flex items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#D1D5DB]">
            {targetType === 'council' ? 'Hedef Kurul Seçimi' : 'Hedef Birim Seçimi'}
          </span>
          <label className="inline-flex items-center gap-2 text-xs text-[#E5E7EB] cursor-pointer">
            <input
              type="checkbox"
              checked={multiMode}
              onChange={(e) => {
                setMultiMode(e.target.checked);
                if (!e.target.checked && selectedIds.length > 1) {
                  setSelectedIds([selectedIds[0]]);
                }
              }}
              className="accent-white"
            />
            <span>Çoklu hedef seç (her hedefe ayrı teslimat)</span>
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2 max-h-60 overflow-y-auto pr-1">
          {targets.map((t) => {
            const active = selectedIds.includes(t.id);
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => toggleTarget(t.id)}
                className={`text-left px-3 py-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                  active
                    ? 'border-white bg-[#1B1722] text-white'
                    : 'border-[#C4C9D4]/25 bg-[#070609] text-[#D1D5DB] hover:border-white/60'
                }`}
              >
                <div className="font-medium truncate">{t.label}</div>
                {t.sub && <div className="text-[11px] text-[#9CA3AF] truncate mt-0.5">{t.sub}</div>}
              </button>
            );
          })}
        </div>
      </div>

      <div className="grid grid-cols-1 gap-4">
        <div>
          <label className="block text-xs font-medium text-[#D1D5DB] mb-1.5">
            Talimat Başlığı
          </label>
          <input
            type="text"
            required
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder="Talimat konusu..."
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] focus:outline-none focus:border-white"
          />
        </div>
        <div>
          <label className="block text-xs font-medium text-[#D1D5DB] mb-1.5">Talimat Metni</label>
          <textarea
            rows={4}
            required
            value={bodyText}
            onChange={(e) => setBodyText(e.target.value)}
            placeholder="Gönderilecek resmi talimatın ayrıntıları..."
            className="w-full px-3.5 py-2.5 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] focus:outline-none focus:border-white"
          />
        </div>

        <AttachmentUploader
          attachments={attachments}
          onChange={setAttachments}
          currentUser={currentUser}
          category="talimat"
          visibility="all"
          label="Talimat Eki (Fotoğraf veya Belge)"
        />
      </div>

      {feedback && (
        <div
          className={`p-3 rounded-lg border text-xs ${
            feedback.type === 'ok'
              ? 'border-emerald-500/40 bg-emerald-950/50 text-emerald-200'
              : 'border-rose-500/40 bg-rose-950/50 text-rose-200'
          }`}
        >
          {feedback.text}
        </div>
      )}

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={submitting}
          className="inline-flex items-center gap-2 px-5 py-2.5 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white transition-colors cursor-pointer disabled:opacity-60 whitespace-nowrap"
        >
          <Send className="w-3.5 h-3.5" />
          <span>{submitting ? 'Gönderiliyor...' : 'Talimatı Gönder'}</span>
        </button>
      </div>
    </form>
  );
};
