import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  FileText,
  Globe,
  Image as ImageIcon,
  Loader2,
  MessageSquare,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Video,
  Volume2,
} from 'lucide-react';
import {
  DEFAULT_ASSISTANT_NAME,
  listAllAssistantProfilesForQueen,
  listAssistantMessages,
  listAssistantThreads,
} from '../lib/assistantClient';
import {
  downloadFirestoreFile,
  fetchFileObjectUrl,
  formatDateTime,
  isQueenUser,
} from '../lib/portalStore';
import type {
  AssistantMessage,
  AssistantProfile,
  AssistantThread,
  FileAttachment,
  PortalUser,
} from '../types/portal';

interface QueenAssistantAuditPanelProps {
  currentUser: PortalUser;
  initialOwnerUid?: string | null;
}

type AuditFilterMode = 'all' | 'text' | 'voice' | 'video';

interface WebSourceItem {
  url: string;
  title?: string;
}

const SOURCES_MARKER = '\n\nKaynaklar:\n';

function parseSourcesBlock(text: string): { cleanText: string; sources: WebSourceItem[] } {
  const idx = text.lastIndexOf(SOURCES_MARKER);
  if (idx === -1) return { cleanText: text, sources: [] };
  const cleanText = text.slice(0, idx).trim();
  const block = text.slice(idx + SOURCES_MARKER.length).trim();
  const sources: WebSourceItem[] = [];
  const seen = new Set<string>();
  for (const rawLine of block.split('\n')) {
    const line = rawLine.replace(/^-\s*/, '').trim();
    if (!line) continue;
    const parts = line.split(' | ');
    const url = (parts.length >= 2 ? parts[parts.length - 1] : parts[0]).trim();
    const title = parts.length >= 2 ? parts.slice(0, -1).join(' | ').trim() : '';
    if (!/^https?:\/\//i.test(url) || seen.has(url)) continue;
    seen.add(url);
    sources.push({ url, title: title || undefined });
  }
  return { cleanText, sources };
}

function AuditMediaCard({ file }: { file: FileAttachment }) {
  const [url, setUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const mime = (file.mime_type || '').toLowerCase();
  const fname = (file.original_name || '').toLowerCase();
  const isImage = mime.startsWith('image/');
  const isVideo = mime.startsWith('video/') || /\.(webm|mp4|mov|m4v|ogv)$/.test(fname);
  const isAudio = !isVideo && (mime.startsWith('audio/') || /\.(weba|ogg|mp3|m4a|wav)$/.test(fname));

  useEffect(() => {
    if (!isImage && !isAudio && !isVideo) return;
    let active = true;
    let objUrl = '';
    setLoading(true);
    fetchFileObjectUrl(file.id)
      .then((u) => {
        if (active) {
          objUrl = u;
          setUrl(u);
        } else {
          URL.revokeObjectURL(u);
        }
      })
      .catch(() => {
        if (active) setUrl(null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
      if (objUrl) URL.revokeObjectURL(objUrl);
    };
  }, [file.id, isImage, isAudio, isVideo]);

  return (
    <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-lg p-2.5 space-y-2 max-w-md">
      {isImage && url && (
        <img
          src={url}
          alt={file.original_name}
          className="w-full max-h-64 object-contain rounded-md bg-black/40"
        />
      )}
      {isAudio && url && (
        <audio controls src={url} className="w-full h-9" />
      )}
      {isVideo && url && (
        <video
          controls
          playsInline
          preload="metadata"
          src={url}
          className="w-full max-h-72 rounded-md bg-black"
        />
      )}
      {loading && (isImage || isAudio || isVideo) && (
        <div className="flex items-center gap-2 text-[11px] text-[#B8BDC7]">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          <span>Kayıt yükleniyor…</span>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          {isImage ? (
            <ImageIcon className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          ) : isAudio ? (
            <Volume2 className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          ) : isVideo ? (
            <Video className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          ) : (
            <FileText className="w-3.5 h-3.5 text-[#E5E7EB] shrink-0" />
          )}
          <span className="text-[11px] text-[#E5E7EB] truncate">{file.original_name}</span>
        </div>
        <button
          type="button"
          onClick={() => void downloadFirestoreFile(file)}
          className="inline-flex items-center gap-1 px-2 py-1 text-[10px] font-medium rounded border border-[#C4C9D4]/30 bg-[#070609] text-white hover:border-white cursor-pointer shrink-0"
        >
          <Download className="w-3 h-3" />
          <span>İndir</span>
        </button>
      </div>
    </div>
  );
}

export const QueenAssistantAuditPanel: React.FC<QueenAssistantAuditPanelProps> = ({
  currentUser,
  initialOwnerUid = null,
}) => {
  const isQueen = isQueenUser(currentUser);
  const [threads, setThreads] = useState<AssistantThread[]>([]);
  const [profiles, setProfiles] = useState<AssistantProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [selectedOwnerUid, setSelectedOwnerUid] = useState<string>(initialOwnerUid || '');
  const [filterMode, setFilterMode] = useState<AuditFilterMode>('all');
  const [search, setSearch] = useState('');

  const [activeThread, setActiveThread] = useState<AssistantThread | null>(null);
  const [messages, setMessages] = useState<AssistantMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState(false);

  useEffect(() => {
    if (initialOwnerUid) {
      setSelectedOwnerUid(initialOwnerUid);
    }
  }, [initialOwnerUid]);

  const loadAll = useCallback(async () => {
    if (!isQueen) return;
    setLoading(true);
    setError('');
    try {
      const [allThreads, allProfiles] = await Promise.all([
        listAssistantThreads(currentUser, 'ALL'),
        listAllAssistantProfilesForQueen(currentUser),
      ]);
      setThreads(allThreads);
      setProfiles(allProfiles);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Asistan kayıtları yüklenemedi.');
    } finally {
      setLoading(false);
    }
  }, [isQueen, currentUser]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  useEffect(() => {
    if (!activeThread || !isQueen) {
      setMessages([]);
      return;
    }
    let active = true;
    setLoadingMessages(true);
    listAssistantMessages(activeThread.id, activeThread.owner_uid)
      .then((msgs) => {
        if (!active) return;
        const seen = new Map<string, AssistantMessage>();
        for (const m of msgs) seen.set(m.id, m);
        setMessages(
          Array.from(seen.values()).sort((a, b) =>
            (a.created_at || '').localeCompare(b.created_at || '')
          )
        );
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Mesajlar yüklenemedi.');
        setMessages([]);
      })
      .finally(() => {
        if (active) setLoadingMessages(false);
      });
    return () => {
      active = false;
    };
  }, [activeThread?.id, activeThread?.owner_uid, isQueen]);

  const owners = useMemo(() => {
    const map = new Map<
      string,
      {
        uid: string;
        name: string;
        title: string;
        assistantName: string;
        total: number;
        voice: number;
        video: number;
        lastAt: string;
      }
    >();
    for (const p of profiles) {
      map.set(p.uid, {
        uid: p.uid,
        name: p.owner_name || 'Yetkili',
        title: p.owner_title || '',
        assistantName: p.assistant_name || DEFAULT_ASSISTANT_NAME,
        total: 0,
        voice: 0,
        video: 0,
        lastAt: p.updated_at || '',
      });
    }
    for (const t of threads) {
      const existing = map.get(t.owner_uid) || {
        uid: t.owner_uid,
        name: t.owner_name || 'Yetkili',
        title: t.owner_title || '',
        assistantName: DEFAULT_ASSISTANT_NAME,
        total: 0,
        voice: 0,
        video: 0,
        lastAt: '',
      };
      existing.total += 1;
      if (t.mode === 'voice') existing.voice += 1;
      if (t.mode === 'video') existing.video += 1;
      if ((t.updated_at || '') > existing.lastAt) existing.lastAt = t.updated_at || '';
      map.set(t.owner_uid, existing);
    }
    return Array.from(map.values()).sort((a, b) => (b.lastAt || '').localeCompare(a.lastAt || ''));
  }, [profiles, threads]);

  const kpis = useMemo(
    () => ({
      totalThreads: threads.length,
      voiceThreads: threads.filter((t) => t.mode === 'voice').length,
      videoThreads: threads.filter((t) => t.mode === 'video').length,
      ownersCount: owners.length,
    }),
    [threads, owners.length]
  );

  const filteredThreads = useMemo(() => {
    const q = search.trim().toLowerCase();
    return threads.filter((t) => {
      if (selectedOwnerUid && t.owner_uid !== selectedOwnerUid) return false;
      if (filterMode !== 'all' && t.mode !== filterMode) return false;
      if (q) {
        const hay = `${t.owner_name} ${t.owner_title || ''} ${t.title} ${t.last_message_preview || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [threads, selectedOwnerUid, filterMode, search]);

  useEffect(() => {
    if (filteredThreads.length === 0) {
      setActiveThread(null);
      return;
    }
    setActiveThread((prev) =>
      prev && filteredThreads.some((t) => t.id === prev.id) ? prev : filteredThreads[0]
    );
  }, [filteredThreads]);

  if (!isQueen) return null;

  const activeOwnerProfile = activeThread
    ? profiles.find((p) => p.uid === activeThread.owner_uid)
    : undefined;

  return (
    <div className="space-y-4">
      {/* Header & Security Notice */}
      <div className="rounded-xl border border-[#C4C9D4]/30 bg-[#0E0C12] p-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#E5E7EB]">
            <ShieldCheck className="w-4 h-4 text-[#EAECEF]" />
            <span>Sadece Cadıların Kraliçesi · Salt Okunur Arşiv</span>
          </div>
          <h3 className="font-serif text-xl font-semibold text-white mt-0.5">
            Asistan Sohbetleri, Arama ve Görüntü Kayıtları
          </h3>
          <p className="text-xs text-[#B8BDC7] mt-0.5">
            Tüm yetkililerin yazılı sohbetleri, sesli arama kayıtları ve görüntülü görüşme kayıtları burada kalıcı olarak görüntülenir.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-[#C4C9D4]/35 bg-[#070609] px-3 py-2 text-xs font-medium text-white hover:border-white disabled:opacity-50 cursor-pointer"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Yenile</span>
        </button>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[#B8BDC7]">Toplam Sohbet</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
            {kpis.totalThreads}
          </div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[#B8BDC7]">Arama Kaydı (Sesli)</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
            {kpis.voiceThreads}
          </div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[#B8BDC7]">Görüntü Kaydı (Video)</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
            {kpis.videoThreads}
          </div>
        </div>
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3.5">
          <div className="text-[#B8BDC7]">Kayıtlı Yetkili</div>
          <div className="font-mono tabular-nums text-xl font-semibold text-white mt-0.5">
            {kpis.ownersCount}
          </div>
        </div>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/50 px-4 py-3 text-xs text-rose-200 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}

      {/* Filter Bar */}
      <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] p-3 flex flex-col sm:flex-row gap-2.5 sm:items-center">
        <div className="flex flex-wrap gap-1">
          {([
            { id: 'all', label: 'Tümü' },
            { id: 'text', label: 'Sohbetler' },
            { id: 'voice', label: 'Arama Kayıtları' },
            { id: 'video', label: 'Görüntü Kayıtları' },
          ] as Array<{ id: AuditFilterMode; label: string }>).map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setFilterMode(f.id)}
              className={`px-3 py-1.5 text-[11px] font-medium rounded-lg border cursor-pointer ${
                filterMode === f.id
                  ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                  : 'bg-[#070609] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        <select
          value={selectedOwnerUid}
          onChange={(e) => setSelectedOwnerUid(e.target.value)}
          className="rounded-lg border border-[#C4C9D4]/30 bg-[#070609] px-3 py-1.5 text-xs text-white focus:border-white focus:outline-none"
        >
          <option value="">Tüm Yetkililer ({owners.length})</option>
          {owners.map((o) => (
            <option key={o.uid} value={o.uid}>
              {o.name} ({o.total} kayıt)
            </option>
          ))}
        </select>

        <div className="relative flex-1 min-w-[180px]">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-[#9CA3AF]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Yetkili, başlık veya içerik ara..."
            className="w-full rounded-lg border border-[#C4C9D4]/30 bg-[#070609] py-1.5 pl-8 pr-3 text-xs text-white placeholder:text-[#9CA3AF] focus:border-white focus:outline-none"
          />
        </div>
      </div>

      {/* Main Split Inspection Area */}
      <div className="grid grid-cols-1 lg:grid-cols-[320px_1fr] gap-4 min-h-[540px]">
        {/* Thread / Call List */}
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] flex flex-col overflow-hidden max-h-[680px]">
          <div className="px-3.5 py-2.5 border-b border-[#C4C9D4]/20 bg-[#070609] text-[11px] font-medium text-[#D1D5DB] flex items-center justify-between">
            <span>Kayıt Listesi</span>
            <span className="font-mono tabular-nums">{filteredThreads.length}</span>
          </div>
          <div className="flex-1 overflow-y-auto p-2 space-y-1.5">
            {loading && (
              <div className="py-10 text-center text-xs text-[#B8BDC7] flex items-center justify-center gap-2">
                <Loader2 className="w-4 h-4 animate-spin" />
                <span>Yükleniyor…</span>
              </div>
            )}
            {!loading && filteredThreads.length === 0 && (
              <div className="py-10 px-4 text-center text-xs text-[#B8BDC7]">
                Bu filtreye uygun sohbet, arama veya görüntü kaydı bulunamadı.
              </div>
            )}
            {filteredThreads.map((t) => {
              const selected = activeThread?.id === t.id;
              return (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => setActiveThread(t)}
                  className={`w-full text-left p-2.5 rounded-lg border transition-colors cursor-pointer space-y-1 ${
                    selected
                      ? 'bg-[#46034D] border-white/70 text-white'
                      : 'bg-[#070609] border-[#C4C9D4]/15 text-[#E5E7EB] hover:border-[#C4C9D4]/50'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold truncate">{t.owner_name}</span>
                    <span className="inline-flex items-center gap-1 text-[10px] text-[#D1D5DB] shrink-0">
                      {t.mode === 'video' ? (
                        <Video className="w-3 h-3" />
                      ) : t.mode === 'voice' ? (
                        <Phone className="w-3 h-3" />
                      ) : (
                        <MessageSquare className="w-3 h-3" />
                      )}
                      {t.is_archived === 1 && <Archive className="w-3 h-3" />}
                    </span>
                  </div>
                  <div className="text-xs truncate">{t.title}</div>
                  {t.last_message_preview && (
                    <div className="text-[11px] text-[#B8BDC7] truncate">
                      {t.last_message_preview}
                    </div>
                  )}
                  <div className="text-[10px] text-[#9CA3AF] font-mono tabular-nums">
                    {t.mode === 'video' ? 'Görüntülü' : t.mode === 'voice' ? 'Sesli' : 'Yazılı'} · {t.message_count} mesaj · {formatDateTime(t.updated_at || t.created_at)}
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        {/* Message & Recording Detail View */}
        <div className="rounded-xl border border-[#C4C9D4]/25 bg-[#0E0C12] flex flex-col overflow-hidden max-h-[680px]">
          {!activeThread ? (
            <div className="flex-1 flex items-center justify-center p-10 text-xs text-[#B8BDC7] text-center">
              İncelemek için soldan bir sohbet, sesli arama veya görüntülü görüşme kaydı seçin.
            </div>
          ) : (
            <>
              <div className="px-4 py-3 border-b border-[#C4C9D4]/20 bg-[#070609] flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[11px] text-[#D1D5DB]">
                    {activeThread.owner_name}
                    {activeThread.owner_title ? ` · ${activeThread.owner_title}` : ''} · Asistan: {activeOwnerProfile?.assistant_name || DEFAULT_ASSISTANT_NAME}
                  </div>
                  <h4 className="font-serif text-lg font-semibold text-white truncate">
                    {activeThread.title}
                  </h4>
                </div>
                <span className="text-[11px] text-amber-200 border border-amber-400/35 bg-amber-950/35 rounded-lg px-2.5 py-1">
                  Salt Okunur · Silinemez
                </span>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {loadingMessages ? (
                  <div className="py-10 text-center text-xs text-[#B8BDC7] flex items-center justify-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Kayıt içerikleri yükleniyor…</span>
                  </div>
                ) : messages.length === 0 ? (
                  <div className="py-10 text-center text-xs text-[#B8BDC7]">
                    Bu sohbet içinde henüz mesaj kaydı bulunmuyor.
                  </div>
                ) : (
                  messages.map((msg) => {
                    const isUser = msg.role === 'user';
                    const parsed = !isUser
                      ? parseSourcesBlock(msg.content_text)
                      : { cleanText: msg.content_text, sources: [] as WebSourceItem[] };
                    return (
                      <div
                        key={msg.id}
                        className={`flex flex-col ${isUser ? 'items-end' : 'items-start'} space-y-1.5`}
                      >
                        <div className="text-[10px] text-[#B8BDC7] px-1">
                          {isUser
                            ? activeThread.owner_name
                            : activeOwnerProfile?.assistant_name || DEFAULT_ASSISTANT_NAME}{' '}
                          · <span className="font-mono">{formatDateTime(msg.created_at)}</span>
                          {msg.input_mode === 'voice_live' && ' · Sesli Arama Kaydı'}
                          {msg.input_mode === 'video_live' && ' · Görüntü Kaydı'}
                          {msg.input_mode === 'voice_dictation' && ' · Sesli Yazım'}
                        </div>

                        <div
                          className={`max-w-[90%] sm:max-w-[82%] rounded-xl px-4 py-2.5 text-sm leading-relaxed whitespace-pre-wrap break-words border ${
                            isUser
                              ? 'bg-[#46034D] border-[#C4C9D4]/35 text-white'
                              : 'bg-[#070609] border-[#C4C9D4]/25 text-[#F3F4F6]'
                          }`}
                        >
                          {parsed.cleanText}
                        </div>

                        {parsed.sources.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 max-w-[90%] sm:max-w-[82%]">
                            {parsed.sources.map((src, sIdx) => (
                              <a
                                key={`${msg.id}_src_${sIdx}`}
                                href={src.url}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border border-[#C4C9D4]/30 bg-[#070609] hover:border-white text-[11px] text-[#E5E7EB]"
                              >
                                <Globe className="w-3 h-3 shrink-0" />
                                <span className="truncate max-w-[220px]">{src.title || src.url}</span>
                                <ExternalLink className="w-3 h-3 shrink-0 text-[#9CA3AF]" />
                              </a>
                            ))}
                          </div>
                        )}

                        {Array.isArray(msg.tool_actions) && msg.tool_actions.length > 0 && (
                          <div className="flex flex-wrap gap-1.5 max-w-[90%] sm:max-w-[82%]">
                            {msg.tool_actions.map((act, idx) => (
                              <div
                                key={`${msg.id}_act_${idx}`}
                                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] ${
                                  act.ok
                                    ? 'border-emerald-400/40 bg-emerald-950/40 text-emerald-200'
                                    : 'border-rose-400/40 bg-rose-950/40 text-rose-200'
                                }`}
                              >
                                {act.ok ? (
                                  <CheckCircle2 className="w-3 h-3 shrink-0" />
                                ) : (
                                  <AlertCircle className="w-3 h-3 shrink-0" />
                                )}
                                <span>{act.summary}</span>
                              </div>
                            ))}
                          </div>
                        )}

                        {Array.isArray(msg.attachments) && msg.attachments.length > 0 && (
                          <div className="space-y-2 max-w-[90%] sm:max-w-[82%]">
                            {msg.attachments.map((att) => (
                              <AuditMediaCard key={att.id} file={att} />
                            ))}
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
