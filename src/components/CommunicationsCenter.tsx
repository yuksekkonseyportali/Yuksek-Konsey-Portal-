import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCheck, Mail, Send } from 'lucide-react';
import {
  formatDateTime,
  listCorrespondence,
  listDirectives,
  listNotifications,
  markAllNotificationsRead,
  markCorrespondenceRead,
  markDirectiveRead,
  markNotificationRead,
  sendCorrespondence,
} from '../lib/portalStore';
import type {
  CorrespondenceRecord,
  Council,
  DirectiveRecord,
  FileAttachment,
  PortalNotification,
  PortalUser,
  Unit,
} from '../types/portal';
import { AttachmentList, AttachmentUploader } from './AttachmentField';
import { DirectiveComposer } from './DirectiveComposer';

interface CommunicationsCenterProps {
  initialSection: 'notifications' | 'directives' | 'correspondence';
  councils: Council[];
  units: Unit[];
  currentUser: PortalUser;
  onDataChanged: () => void;
}

export const CommunicationsCenter: React.FC<CommunicationsCenterProps> = ({
  initialSection,
  councils,
  units,
  currentUser,
  onDataChanged,
}) => {
  const [section, setSection] = useState(initialSection);
  useEffect(() => setSection(initialSection), [initialSection]);

  const [notifications, setNotifications] = useState<PortalNotification[]>([]);
  const [directives, setDirectives] = useState<DirectiveRecord[]>([]);
  const [messages, setMessages] = useState<CorrespondenceRecord[]>([]);

  // Correspondence compose
  const [recipientCouncilId, setRecipientCouncilId] = useState<string>(
    currentUser.council_id || councils[0]?.id || ''
  );
  const [msgTitle, setMsgTitle] = useState('');
  const [msgBody, setMsgBody] = useState('');
  const [msgAttachments, setMsgAttachments] = useState<FileAttachment[]>([]);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (!recipientCouncilId && councils.length > 0) {
      setRecipientCouncilId(currentUser.council_id || councils[0].id);
    }
  }, [councils, currentUser.council_id, recipientCouncilId]);

  const canSendDirectives =
    currentUser.scope === 'top_executive' ||
    currentUser.scope === 'council_chair' ||
    currentUser.unit_slug === 'reklam-ve-kampanya' ||
    currentUser.unit_slug === 'ic-istihbarat' ||
    currentUser.unit_slug === 'dis-istihbarat' ||
    currentUser.unit_slug === 'guvenlik-ve-kriz';

  const loadAll = useCallback(async () => {
    const [nList, dList, cList] = await Promise.all([
      listNotifications(currentUser),
      listDirectives(currentUser),
      listCorrespondence(currentUser),
    ]);
    setNotifications(nList);
    setDirectives(dList);
    setMessages(cList);
  }, [currentUser]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleMarkAllRead = async () => {
    await markAllNotificationsRead(currentUser);
    await loadAll();
    onDataChanged();
  };

  const handleMarkNotificationRead = async (id: string) => {
    await markNotificationRead(id);
    await loadAll();
    onDataChanged();
  };

  const handleMarkDirectiveRead = async (id: string) => {
    await markDirectiveRead(currentUser, id);
    await loadAll();
    onDataChanged();
  };

  const handleMarkCorrespondenceRead = async (id: string) => {
    await markCorrespondenceRead(id);
    await loadAll();
    onDataChanged();
  };

  const handleSendCorrespondence = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    try {
      await sendCorrespondence(currentUser, councils, {
        recipient_council_id:
          currentUser.scope === 'unit_head' ? currentUser.council_id : recipientCouncilId,
        title: msgTitle,
        body_text: msgBody,
        attachment_ids: msgAttachments.map((a) => a.id),
      });
      setMsgTitle('');
      setMsgBody('');
      setMsgAttachments([]);
      setFeedback({ type: 'ok', text: 'Resmi yazışma başarıyla gönderildi.' });
      await loadAll();
      onDataChanged();
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Yazışma gönderilemedi.',
      });
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#C4C9D4]/25 pb-4">
        <div>
          <h2 className="font-serif text-3xl font-semibold text-white">
            Bildirimler, Talimatlar ve Kurullar Arası Yazışma
          </h2>
          <p className="text-sm text-[#D1D5DB] mt-1">
            Yalnızca yetki alanınıza gönderilen talimatlar, bildirimler ve resmi yazışmalar.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setSection('notifications')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              section === 'notifications'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0E0C12] border-[#C4C9D4]/30 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Bildirimler ({notifications.filter((n) => !n.is_read).length})
          </button>
          <button
            type="button"
            onClick={() => setSection('directives')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              section === 'directives'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0E0C12] border-[#C4C9D4]/30 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Talimatlar ({directives.length})
          </button>
          <button
            type="button"
            onClick={() => setSection('correspondence')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer whitespace-nowrap ${
              section === 'correspondence'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0E0C12] border-[#C4C9D4]/30 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Yazışmalar ({messages.length})
          </button>
        </div>
      </div>

      {/* SECTION: NOTIFICATIONS */}
      {section === 'notifications' && (
        <div className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-sm text-white">
              <Bell className="w-4 h-4" />
              <span>Ortak Bildirim Akışı</span>
            </div>
            <button
              type="button"
              onClick={handleMarkAllRead}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs rounded-lg border border-[#C4C9D4]/35 bg-[#0E0C12] text-[#E5E7EB] hover:text-white hover:border-white cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Tümünü Okundu İşaretle</span>
            </button>
          </div>

          {notifications.length === 0 ? (
            <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#B8BDC7]">
              Bildirim bulunmamaktadır.
            </div>
          ) : (
            <div className="space-y-2.5">
              {notifications.map((n) => {
                const isSaleWarning = n.category === 'randevu';
                const catLabel =
                  n.category === 'randevu'
                    ? 'RANDEVU / SATIŞ UYARISI'
                    : n.category === 'gorev_cevabi'
                      ? 'GÖREV CEVABI'
                      : n.category === 'rapor_yanit'
                        ? 'RAPOR YANITI'
                        : n.category.toUpperCase();
                return (
                <div
                  key={n.id}
                  className={`border rounded-xl p-4 flex flex-wrap items-start justify-between gap-3 ${
                    n.is_read
                      ? 'border-[#C4C9D4]/20 bg-[#070609] opacity-85'
                      : isSaleWarning
                        ? 'border-amber-400/60 bg-amber-950/25'
                        : 'border-white/50 bg-[#0E0C12]'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="text-xs text-[#B8BDC7]">
                      <span
                        className={`font-semibold uppercase ${
                          isSaleWarning ? 'text-amber-200' : 'text-[#E5E7EB]'
                        }`}
                      >
                        {catLabel}
                      </span>{' '}
                      · <span className="font-mono tabular-nums">{formatDateTime(n.created_at)}</span>
                      {!n.is_read && <span className="text-white font-semibold"> · Okunmadı</span>}
                    </div>
                    <div className="font-medium text-sm text-white">{n.title}</div>
                    <p className="text-xs text-[#D1D5DB]">{n.body}</p>
                  </div>
                  {!n.is_read && (
                    <button
                      type="button"
                      onClick={() => handleMarkNotificationRead(n.id)}
                      className="px-3 py-1 text-xs rounded-md border border-[#C4C9D4]/40 bg-[#070609] text-white hover:border-white cursor-pointer"
                    >
                      Okundu
                    </button>
                  )}
                </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* SECTION: DIRECTIVES */}
      {section === 'directives' && (
        <div className="space-y-6">
          {canSendDirectives && (
            <DirectiveComposer
              currentUser={currentUser}
              councils={councils}
              units={units}
              onSent={() => {
                void loadAll();
                onDataChanged();
              }}
            />
          )}

          <div className="space-y-3">
            <h3 className="font-serif text-xl font-semibold text-white">
              Gelen ve Gönderilen Talimatlar ({directives.length})
            </h3>
            {directives.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#B8BDC7]">
                Kayıtlı talimat bulunmamaktadır.
              </div>
            ) : (
              directives.map((d) => {
                const isRecipient =
                  (d.target_type === 'council' && d.target_council_id === currentUser.council_id) ||
                  (d.target_type === 'unit' && d.target_unit_id === currentUser.unit_id);
                return (
                  <div
                    key={d.id}
                    className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-2.5"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
                      <div>
                        <span className="text-white font-medium">
                          Hedef: {d.target_council_name || d.target_unit_name}
                        </span>{' '}
                        · <span>Gönderen: {d.sender_name} ({d.sender_title})</span> ·{' '}
                        <span className="font-mono">{formatDateTime(d.created_at)}</span>
                      </div>
                      <div className="flex items-center gap-2">
                        <span className={d.is_read ? 'text-emerald-400' : 'text-amber-300'}>
                          {d.is_read
                            ? `Okundu (${d.read_by_name || ''})`
                            : 'Okunmadı'}
                        </span>
                        {!d.is_read && isRecipient && (
                          <button
                            type="button"
                            onClick={() => handleMarkDirectiveRead(d.id)}
                            className="px-2.5 py-1 rounded border border-[#C4C9D4]/40 bg-[#070609] text-white hover:border-white cursor-pointer"
                          >
                            Okundu İşaretle
                          </button>
                        )}
                      </div>
                    </div>
                    <h4 className="font-serif text-lg font-semibold text-white">{d.title}</h4>
                    <p className="text-sm text-[#E5E7EB] whitespace-pre-wrap">{d.body_text}</p>
                    <AttachmentList attachments={d.attachments} />
                  </div>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* SECTION: CORRESPONDENCE */}
      {section === 'correspondence' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
          <form
            onSubmit={handleSendCorrespondence}
            className="lg:col-span-5 border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-4"
          >
            <div className="flex items-center gap-2 text-white">
              <Mail className="w-4 h-4" />
              <h3 className="font-serif text-xl font-semibold text-white">
                {currentUser.scope === 'unit_head'
                  ? 'Kurul Başkanına Yazı Gönder'
                  : 'Kurullar Arası Yazışma Gönder'}
              </h3>
            </div>

            {currentUser.scope !== 'unit_head' ? (
              <div>
                <label className="block text-xs text-[#D1D5DB] mb-1">Alıcı Kurul</label>
                <select
                  value={recipientCouncilId}
                  onChange={(e) => setRecipientCouncilId(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
                >
                  {councils.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.chair_role_title})
                    </option>
                  ))}
                </select>
              </div>
            ) : (
              <div className="text-xs text-[#D1D5DB]">
                Alıcı: <span className="text-white font-medium">{currentUser.council_name}</span>
              </div>
            )}

            <div>
              <label className="block text-xs text-[#D1D5DB] mb-1">Yazı Başlığı</label>
              <input
                type="text"
                required
                value={msgTitle}
                onChange={(e) => setMsgTitle(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>

            <div>
              <label className="block text-xs text-[#D1D5DB] mb-1">Mesaj Metni</label>
              <textarea
                rows={4}
                required
                value={msgBody}
                onChange={(e) => setMsgBody(e.target.value)}
                className="w-full px-3 py-2 text-sm rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
              />
            </div>

            <AttachmentUploader
              attachments={msgAttachments}
              onChange={setMsgAttachments}
              currentUser={currentUser}
              category="yazisma"
              visibility="council"
            />

            {feedback && (
              <div
                className={`p-3 rounded-lg border text-xs ${
                  feedback.type === 'ok'
                    ? 'border-emerald-400/50 bg-[#0B1712] text-emerald-200'
                    : 'border-rose-400/50 bg-[#1B0B10] text-rose-200'
                }`}
              >
                {feedback.text}
              </div>
            )}

            <button
              type="submit"
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 px-4 text-xs font-semibold rounded-lg bg-[#EAECEF] hover:bg-white text-[#09080C] border border-white cursor-pointer"
            >
              <Send className="w-3.5 h-3.5" />
              <span>Yazıyı Gönder</span>
            </button>
          </form>

          <div className="lg:col-span-7 space-y-3">
            <h3 className="font-serif text-xl font-semibold text-white">
              Gelen ve Gönderilen Mesajlar ({messages.length})
            </h3>
            {messages.length === 0 ? (
              <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#B8BDC7]">
                Yazışma kaydı bulunmamaktadır.
              </div>
            ) : (
              messages.map((m) => (
                <div
                  key={m.id}
                  className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-2"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
                    <div>
                      <span className="text-white font-medium">{m.sender_name}</span> (
                      {m.sender_title}) →{' '}
                      <span className="text-[#E5E7EB] font-medium">{m.recipient_council_name}</span> ·{' '}
                      <span className="font-mono">{formatDateTime(m.created_at)}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className={m.is_read ? 'text-emerald-400' : 'text-amber-300'}>
                        {m.is_read ? 'Okundu' : 'İletildi / Okunmadı'}
                      </span>
                      {!m.is_read &&
                        currentUser.scope === 'council_chair' &&
                        currentUser.council_id === m.recipient_council_id && (
                          <button
                            type="button"
                            onClick={() => handleMarkCorrespondenceRead(m.id)}
                            className="px-2.5 py-1 rounded border border-[#C4C9D4]/40 bg-[#070609] text-white cursor-pointer"
                          >
                            Okundu
                          </button>
                        )}
                    </div>
                  </div>
                  <h4 className="font-serif text-lg font-semibold text-white">{m.title}</h4>
                  <p className="text-sm text-[#E5E7EB] whitespace-pre-wrap">{m.body_text}</p>
                  <AttachmentList attachments={m.attachments} />
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
};
