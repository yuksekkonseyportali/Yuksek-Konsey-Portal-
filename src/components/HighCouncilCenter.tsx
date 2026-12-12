import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Archive, Crown, Download, FileText, Search } from 'lucide-react';
import { apiFetch, downloadAuthorizedBlob } from '../lib/api';
import type { HighCouncilLog } from '../types/portal';
import { AttachmentList } from './AttachmentField';

interface MonthlySummaryResponse {
  summary: {
    periodMonth: string;
    title: string;
    developments: unknown[];
    auditReports: unknown[];
    auditMinutes: unknown[];
    directives: unknown[];
    correspondence: unknown[];
    sales: unknown[];
    financialEntries: unknown[];
    intelligenceReports: unknown[];
    emergencies: unknown[];
    logs: unknown[];
    files: unknown[];
  };
  availableMonths: string[];
}

export const HighCouncilCenter: React.FC = () => {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const [selectedMonth, setSelectedMonth] = useState(currentMonth);
  const [availableMonths, setAvailableMonths] = useState<string[]>([currentMonth]);
  const [summary, setSummary] = useState<MonthlySummaryResponse['summary'] | null>(null);
  const [logs, setLogs] = useState<HighCouncilLog[]>([]);
  const [searchText, setSearchText] = useState('');
  const [monthFilterOnLogs, setMonthFilterOnLogs] = useState<string>('');
  const [downloading, setDownloading] = useState<'pdf' | 'zip' | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setError(null);
    try {
      const [sumRes, logRes] = await Promise.all([
        apiFetch<MonthlySummaryResponse>(
          `/api/high-council/monthly-summary?period_month=${encodeURIComponent(selectedMonth)}`
        ),
        apiFetch<{ logs: HighCouncilLog[] }>(
          monthFilterOnLogs
            ? `/api/high-council/logs?period_month=${encodeURIComponent(monthFilterOnLogs)}`
            : '/api/high-council/logs'
        ),
      ]);
      setSummary(sumRes.summary);
      setAvailableMonths(sumRes.availableMonths);
      setLogs(logRes.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Yüksek Konsey kayıtları yüklenemedi.');
    }
  }, [selectedMonth, monthFilterOnLogs]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const filteredLogs = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return logs;
    return logs.filter(
      (l) =>
        l.actor_name.toLowerCase().includes(q) ||
        l.actor_username.toLowerCase().includes(q) ||
        l.council_name.toLowerCase().includes(q) ||
        l.unit_name.toLowerCase().includes(q) ||
        l.action_type.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q)
    );
  }, [logs, searchText]);

  const handleExport = async (format: 'pdf' | 'zip') => {
    setDownloading(format);
    setError(null);
    try {
      const ext = format === 'pdf' ? 'pdf' : 'zip';
      await downloadAuthorizedBlob(
        `/api/high-council/export/${format}?period_month=${encodeURIComponent(selectedMonth)}`,
        `Yuksek_Konsey_Kayitlari_${selectedMonth}.${ext}`
      );
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Dışa aktarma başarısız oldu.');
    } finally {
      setDownloading(null);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#261F27] pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#C8A45D] mb-1">
            <Crown className="w-4 h-4" />
            <span>DEĞİŞTİRİLEMEZ MERKEZİ KAYIT ARŞİVİ</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-[#F8F3EA]">
            YÜKSEK KONSEY&apos;E AKTARILACAK KAYITLAR
          </h2>
          <p className="text-sm text-[#A89F97] mt-1">
            Sistemdeki tüm kurul ve birim işlemleri kalıcı olarak tarih ve kullanıcı kimliğiyle burada
            saklanır.
          </p>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-950/30 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Aylık Yüksek Konsey Arşivi */}
      <div className="border border-[#C8A45D]/35 bg-[#120F15] rounded-xl p-6 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h3 className="font-serif text-2xl font-semibold text-[#E2C483]">
              {summary?.title || 'Aylık Yüksek Konsey Arşivi'}
            </h3>
            <p className="text-xs text-[#A89F97] mt-0.5">
              Seçili aya ait tüm faaliyetler, raporlar, tutanaklar, satışlar, mali kayıtlar ve ekli
              belgeler.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedMonth}
              onChange={(e) => setSelectedMonth(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-[#342931] bg-[#09080A] text-[#F3EFE8] font-mono"
            >
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#7C1D30] hover:bg-[#93243A] text-[#F8F3EA] border border-[#C8A45D]/40 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <FileText className="w-3.5 h-3.5" />
              <span>{downloading === 'pdf' ? 'Hazırlanıyor...' : 'PDF İndir'}</span>
            </button>

            <button
              type="button"
              disabled={downloading !== null}
              onClick={() => handleExport('zip')}
              className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold rounded-lg bg-[#1A151C] hover:bg-[#231B26] text-[#E2C483] border border-[#C8A45D]/40 cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <Archive className="w-3.5 h-3.5" />
              <span>{downloading === 'zip' ? 'Hazırlanıyor...' : 'Ekli ZIP İndir'}</span>
            </button>
          </div>
        </div>

        {summary && (
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-6 gap-3 text-xs">
            <div className="p-3 rounded-lg border border-[#261F27] bg-[#0B090D]">
              <div className="text-[#8E847C]">Gelişmeler</div>
              <div className="font-mono tabular-nums text-lg text-[#F8F3EA] mt-0.5">
                {summary.developments.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#261F27] bg-[#0B090D]">
              <div className="text-[#8E847C]">Denetim & Tutanak</div>
              <div className="font-mono tabular-nums text-lg text-[#F8F3EA] mt-0.5">
                {summary.auditReports.length + summary.auditMinutes.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#261F27] bg-[#0B090D]">
              <div className="text-[#8E847C]">Talimat & Yazışma</div>
              <div className="font-mono tabular-nums text-lg text-[#F8F3EA] mt-0.5">
                {summary.directives.length + summary.correspondence.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#261F27] bg-[#0B090D]">
              <div className="text-[#8E847C]">Satışlar</div>
              <div className="font-mono tabular-nums text-lg text-[#F8F3EA] mt-0.5">
                {summary.sales.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#261F27] bg-[#0B090D]">
              <div className="text-[#8E847C]">Mali Kayıtlar</div>
              <div className="font-mono tabular-nums text-lg text-[#F8F3EA] mt-0.5">
                {summary.financialEntries.length}
              </div>
            </div>
            <div className="p-3 rounded-lg border border-[#261F27] bg-[#0B090D]">
              <div className="text-[#8E847C]">Ekli Dosyalar</div>
              <div className="font-mono tabular-nums text-lg text-[#F8F3EA] mt-0.5">
                {summary.files.length}
              </div>
            </div>
          </div>
        )}
      </div>

      {/* Immutable Audit Log Stream */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h3 className="font-serif text-xl font-semibold text-[#F8F3EA]">
            Merkezi İşlem Kayıtları ({filteredLogs.length})
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[#8E847C] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Kişi, kurul, birim veya işlem ara..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg border border-[#2A2229] bg-[#110F14] text-[#F3EFE8] w-64"
              />
            </div>
            <select
              value={monthFilterOnLogs}
              onChange={(e) => setMonthFilterOnLogs(e.target.value)}
              className="px-3 py-1.5 text-xs rounded-lg border border-[#2A2229] bg-[#110F14] text-[#F3EFE8] font-mono"
            >
              <option value="">Tüm Aylar</option>
              {availableMonths.map((m) => (
                <option key={m} value={m}>
                  {m}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => handleExport('pdf')}
              className="inline-flex items-center gap-1 px-3 py-1.5 text-xs rounded-lg border border-[#342931] bg-[#110F14] text-[#C8A45D] cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Dönem PDF</span>
            </button>
          </div>
        </div>

        <div className="border border-[#261F27] bg-[#110F14] rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#261F27] text-[#A89F97]">
              <tr>
                <th className="px-4 py-3 font-medium">Tarih / Saat</th>
                <th className="px-4 py-3 font-medium">Yetkili</th>
                <th className="px-4 py-3 font-medium">Kurul / Birim</th>
                <th className="px-4 py-3 font-medium">İşlem Türü</th>
                <th className="px-4 py-3 font-medium">Açıklama ve Ekler</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#1E1920]">
              {filteredLogs.map((log) => (
                <tr key={log.id} className="hover:bg-[#16121A] align-top">
                  <td className="px-4 py-3 font-mono tabular-nums text-[#C8A45D] whitespace-nowrap">
                    {log.event_date} {log.event_time}
                  </td>
                  <td className="px-4 py-3">
                    <div className="font-medium text-[#F3EFE8]">{log.actor_name}</div>
                    <div className="text-[11px] text-[#8E847C]">
                      @{log.actor_username} · {log.actor_title}
                    </div>
                  </td>
                  <td className="px-4 py-3 text-[#BFB5AC]">
                    <div>{log.council_name}</div>
                    <div className="text-[11px] text-[#8E847C]">{log.unit_name}</div>
                  </td>
                  <td className="px-4 py-3 font-medium text-[#E2C483] whitespace-nowrap">
                    {log.action_type}
                  </td>
                  <td className="px-4 py-3 text-[#D8CFC4] max-w-md">
                    <div>{log.description}</div>
                    {log.related_entity_type && (
                      <div className="text-[11px] text-[#786F68] font-mono mt-0.5">
                        İlişki: {log.related_entity_type} #{log.related_entity_id}
                      </div>
                    )}
                    <AttachmentList attachments={log.attachments} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
