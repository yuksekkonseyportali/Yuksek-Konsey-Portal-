import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Clock, FileCheck2, Search } from 'lucide-react';
import { formatDateTime, listTaskResponses } from '../lib/portalStore';
import type { PortalUser, TaskResponseRecord } from '../types/portal';
import { AttachmentList } from './AttachmentField';

interface TaskResponsesViewProps {
  currentUser: PortalUser;
  onOpenTasks: () => void;
}

export const TaskResponsesView: React.FC<TaskResponsesViewProps> = ({
  currentUser,
  onOpenTasks,
}) => {
  const [responses, setResponses] = useState<TaskResponseRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('Tümü');

  const loadResponses = useCallback(async () => {
    setLoading(true);
    try {
      const list = await listTaskResponses(currentUser);
      setResponses(list);
    } finally {
      setLoading(false);
    }
  }, [currentUser]);

  useEffect(() => {
    void loadResponses();
  }, [loadResponses]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return responses.filter((r) => {
      if (statusFilter !== 'Tümü' && r.status_after !== statusFilter) return false;
      if (!q) return true;
      const inItems = r.items.some(
        (it) =>
          it.text.toLowerCase().includes(q) || it.response_text.toLowerCase().includes(q)
      );
      return (
        r.task_title.toLowerCase().includes(q) ||
        r.responder_name.toLowerCase().includes(q) ||
        r.task_creator_name.toLowerCase().includes(q) ||
        r.summary_note.toLowerCase().includes(q) ||
        inItems
      );
    });
  }, [responses, search, statusFilter]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#C4C9D4]/25 pb-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#E5E7EB] mb-1">
            <FileCheck2 className="w-3.5 h-3.5" />
            <span>GÖREV SÜREÇLERİ VE GERİ BİLDİRİMLER</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">Görev Cevapları</h2>
          <p className="text-sm text-[#D1D5DB] mt-1">
            Tamamlanan tekli ve çoklu görevlerin metin cevapları, madde durumları ve yüklenen PDF belgeleri.
          </p>
        </div>

        <button
          type="button"
          onClick={onOpenTasks}
          className="px-4 py-2 text-xs font-semibold rounded-lg border border-[#C4C9D4]/40 bg-[#0B090E] text-white hover:bg-[#17131E] hover:border-white transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          Görev Takibine Dön
        </button>
      </div>

      {/* Filters */}
      <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-4 flex flex-wrap gap-3 items-center">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-[#B8BDC7] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Görev başlığı, yanıtlayan, madde veya cevap metninde ara..."
            className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF]"
          />
        </div>

        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white"
        >
          <option value="Tümü">Tüm Durumlar</option>
          <option value="Tamamlandı">Tamamlandı</option>
          <option value="Devam ediyor">Devam ediyor</option>
          <option value="Yeni">Yeni</option>
          <option value="Gecikti">Gecikti</option>
        </select>
      </div>

      {loading ? (
        <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#D1D5DB]">
          Görev cevapları yükleniyor...
        </div>
      ) : filtered.length === 0 ? (
        <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-8 text-center text-sm text-[#B8BDC7]">
          Henüz gönderilmiş görev cevabı bulunmamaktadır.
        </div>
      ) : (
        <div className="space-y-4">
          {filtered.map((resp) => {
            const completedCount = resp.items.filter((it) => it.completed).length;
            return (
              <div
                key={resp.id}
                className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl p-5 space-y-3.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#B8BDC7]">
                  <div>
                    <span className="text-white font-semibold">{resp.responder_name}</span>
                    {resp.responder_title ? ` (${resp.responder_title})` : ''}
                    {' · '}
                    <span>Atayan: {resp.task_creator_name}</span>
                    {resp.council_name ? ` · ${resp.council_name}` : ''}
                    {resp.unit_name ? ` / ${resp.unit_name}` : ''}
                    {' · '}
                    <span className="font-mono tabular-nums">
                      {formatDateTime(resp.submitted_at || resp.created_at)}
                    </span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-xs text-[#D1D5DB]">
                      {resp.task_mode === 'multi' ? 'Çoklu Görev' : 'Tekli Görev'}
                    </span>
                    <span className="text-[#9CA3AF]">·</span>
                    <span
                      className={`font-semibold ${
                        resp.status_after === 'Tamamlandı' ? 'text-emerald-300' : 'text-white'
                      }`}
                    >
                      {resp.status_after}
                    </span>
                  </div>
                </div>

                <h3 className="font-serif text-xl font-semibold text-white">{resp.task_title}</h3>

                {resp.summary_note && (
                  <div className="rounded-lg border border-[#C4C9D4]/20 bg-[#070609] p-3.5 text-xs text-[#E5E7EB] whitespace-pre-wrap">
                    <div className="text-[11px] font-semibold text-white mb-1">
                      Genel Yanıt / Açıklama
                    </div>
                    {resp.summary_note}
                  </div>
                )}

                {resp.items.length > 0 && (
                  <div className="space-y-2.5 pt-1">
                    <div className="text-xs font-semibold text-[#E5E7EB]">
                      Madde Detayları ({completedCount}/{resp.items.length} Tamamlandı)
                    </div>
                    {resp.items.map((it, idx) => (
                      <div
                        key={it.id}
                        className={`rounded-lg border p-3.5 space-y-2 ${
                          it.completed
                            ? 'border-emerald-400/40 bg-[#0A1410]'
                            : 'border-[#C4C9D4]/20 bg-[#070609]'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                          <span className="text-white font-medium">
                            <span className="font-mono text-[#B8BDC7] mr-1.5">{idx + 1}.</span>
                            {it.text}
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 font-semibold ${
                              it.completed ? 'text-emerald-300' : 'text-[#B8BDC7]'
                            }`}
                          >
                            {it.completed ? (
                              <>
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Tamamlandı</span>
                              </>
                            ) : (
                              <>
                                <Clock className="w-3.5 h-3.5" />
                                <span>Bekliyor</span>
                              </>
                            )}
                          </span>
                        </div>

                        {it.response_text && (
                          <p className="text-xs text-[#D1D5DB] whitespace-pre-wrap">
                            <strong className="text-white">Cevap: </strong>
                            {it.response_text}
                          </p>
                        )}

                        <AttachmentList attachments={it.attachments} />
                      </div>
                    ))}
                  </div>
                )}

                {resp.attachments && resp.attachments.length > 0 && (
                  <div className="pt-1 border-t border-[#C4C9D4]/20">
                    <div className="text-xs font-semibold text-[#E5E7EB] mb-1">
                      Eklenen PDF ve Belgeler
                    </div>
                    <AttachmentList attachments={resp.attachments} />
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
