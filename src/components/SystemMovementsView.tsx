import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, Download, Search, ShieldAlert, Trash2 } from 'lucide-react';
import { exportArchiveBundle, listSystemMovements } from '../lib/portalStore';
import type { HighCouncilLog, PortalUser, SecurityEventRecord } from '../types/portal';
import { AttachmentList } from './AttachmentField';

type MovementTab = 'all' | 'deletions' | 'auth' | 'security';

interface SystemMovementsViewProps {
  currentUser: PortalUser;
}

export const SystemMovementsView: React.FC<SystemMovementsViewProps> = ({ currentUser }) => {
  const [logs, setLogs] = useState<HighCouncilLog[]>([]);
  const [securityEvents, setSecurityEvents] = useState<SecurityEventRecord[]>([]);
  const [availableMonths, setAvailableMonths] = useState<string[]>([]);
  const [monthFilter, setMonthFilter] = useState<string>('');
  const [searchText, setSearchText] = useState('');
  const [activeTab, setActiveTab] = useState<MovementTab>('all');
  const [downloading, setDownloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadMovements = useCallback(async () => {
    setError(null);
    try {
      const res = await listSystemMovements(monthFilter || undefined);
      setLogs(res.logs);
      setSecurityEvents(res.securityEvents || []);
      setAvailableMonths(res.availableMonths || []);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sistem hareketleri yüklenemedi.');
    }
  }, [monthFilter]);

  useEffect(() => {
    void loadMovements();
  }, [loadMovements]);

  const deletionLogs = useMemo(
    () =>
      logs.filter(
        (l) =>
          l.action_type.toLowerCase().includes('silindi') ||
          l.action_type.toLowerCase().includes('pasif') ||
          l.description.toLowerCase().includes('silindi')
      ),
    [logs]
  );

  const authLogs = useMemo(
    () =>
      logs.filter(
        (l) =>
          l.action_type.includes('Oturum') ||
          l.action_type.includes('Kullanıcı') ||
          l.action_type.includes('Davet') ||
          l.action_type.includes('Giriş') ||
          l.action_type.includes('Kurulum') ||
          l.action_type.includes('Yedek') ||
          l.action_type.includes('İndirildi')
      ),
    [logs]
  );

  const filteredLogs = useMemo(() => {
    const source =
      activeTab === 'deletions' ? deletionLogs : activeTab === 'auth' ? authLogs : logs;
    const q = searchText.trim().toLowerCase();
    if (!q) return source;
    return source.filter(
      (l) =>
        l.actor_name.toLowerCase().includes(q) ||
        l.actor_username.toLowerCase().includes(q) ||
        l.council_name.toLowerCase().includes(q) ||
        l.unit_name.toLowerCase().includes(q) ||
        l.action_type.toLowerCase().includes(q) ||
        l.description.toLowerCase().includes(q)
    );
  }, [activeTab, deletionLogs, authLogs, logs, searchText]);

  const filteredSecurity = useMemo(() => {
    const q = searchText.trim().toLowerCase();
    if (!q) return securityEvents;
    return securityEvents.filter(
      (e) =>
        e.username.toLowerCase().includes(q) ||
        e.event_type.toLowerCase().includes(q) ||
        e.detail.toLowerCase().includes(q)
    );
  }, [securityEvents, searchText]);

  const handleExportLogsPdf = async () => {
    setDownloading(true);
    setError(null);
    try {
      const m = monthFilter || 'all';
      await exportArchiveBundle(currentUser, 'pdf', {
        periodMonth: m,
        includeSystemLogs: true,
        label: 'Sistem_Hareketleri',
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'PDF indirilemedi.');
    } finally {
      setDownloading(false);
    }
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-[#C4C9D4]/25 pb-4 flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2 text-xs text-[#E5E7EB] mb-1">
            <Activity className="w-4 h-4 text-[#EAECEF]" />
            <span>DEĞİŞTİRİLEMEZ DENETİM İZİ VE SİLİNEN KAYIT TAKİBİ</span>
          </div>
          <h2 className="font-serif text-3xl font-semibold text-white">Sistem Hareketleri</h2>
          <p className="text-sm text-[#B8BDC7] mt-1">
            Giriş/çıkış hareketleri, hesap ve davet işlemleri, güvenlik olayları ve silindi olarak işaretlenen
            tüm kayıtların eksiksiz geçmişi.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            value={monthFilter}
            onChange={(e) => setMonthFilter(e.target.value)}
            className="px-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white font-mono"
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
            disabled={downloading}
            onClick={handleExportLogsPdf}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold rounded-lg border border-white bg-[#EAECEF] hover:bg-white text-[#09080C] cursor-pointer whitespace-nowrap disabled:opacity-60"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{downloading ? 'Hazırlanıyor...' : 'Sistem Hareketleri PDF'}</span>
          </button>
        </div>
      </div>

      {error && (
        <div className="p-3.5 rounded-xl border border-rose-500/40 bg-rose-950/50 text-xs text-rose-200">
          {error}
        </div>
      )}

      {/* Filter Tabs + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          <button
            type="button"
            onClick={() => setActiveTab('all')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              activeTab === 'all'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Tüm Sistem Hareketleri ({logs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('deletions')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              activeTab === 'deletions'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-rose-300 hover:border-white/50'
            }`}
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Silinen / Pasif Kayıtlar ({deletionLogs.length})</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('auth')}
            className={`px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              activeTab === 'auth'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-[#D1D5DB] hover:text-white'
            }`}
          >
            Giriş, Hesap &amp; Dışa Aktarma ({authLogs.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('security')}
            className={`inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium rounded-lg border cursor-pointer transition-colors ${
              activeTab === 'security'
                ? 'bg-[#EAECEF] border-white text-[#09080C] font-semibold'
                : 'bg-[#0B090E] border-[#C4C9D4]/25 text-amber-300 hover:border-white/50'
            }`}
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Güvenlik Olayları ({securityEvents.length})</span>
          </button>
        </div>

        <div className="relative">
          <Search className="w-3.5 h-3.5 text-[#9CA3AF] absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Yetkili, işlem veya detay ara..."
            className="pl-8 pr-3 py-2 text-xs rounded-lg border border-[#C4C9D4]/30 bg-[#070609] text-white placeholder:text-[#9CA3AF] w-64"
          />
        </div>
      </div>

      {activeTab === 'security' ? (
        <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#C4C9D4]/20 text-[#D1D5DB]">
              <tr>
                <th className="px-4 py-3 font-medium">Tarih</th>
                <th className="px-4 py-3 font-medium">Olay Türü</th>
                <th className="px-4 py-3 font-medium">Kullanıcı</th>
                <th className="px-4 py-3 font-medium">Detay</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C4C9D4]/15">
              {filteredSecurity.length === 0 ? (
                <tr>
                  <td colSpan={4} className="px-4 py-8 text-center text-[#9CA3AF]">
                    Güvenlik olayı kaydı bulunamadı.
                  </td>
                </tr>
              ) : (
                filteredSecurity.map((ev) => (
                  <tr key={ev.id} className="hover:bg-[#17131E]">
                    <td className="px-4 py-3 font-mono tabular-nums text-[#D1D5DB] whitespace-nowrap">
                      {ev.created_at}
                    </td>
                    <td className="px-4 py-3 font-medium text-rose-300 whitespace-nowrap">
                      {ev.event_type}
                    </td>
                    <td className="px-4 py-3 text-[#B8BDC7]">@{ev.username || 'anonim'}</td>
                    <td className="px-4 py-3 text-[#E5E7EB]">{ev.detail}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="border border-[#C4C9D4]/25 bg-[#0E0C12] rounded-xl overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#C4C9D4]/20 text-[#D1D5DB]">
              <tr>
                <th className="px-4 py-3 font-medium">Tarih / Saat</th>
                <th className="px-4 py-3 font-medium">Yetkili</th>
                <th className="px-4 py-3 font-medium">Kurul / Birim</th>
                <th className="px-4 py-3 font-medium">İşlem Türü</th>
                <th className="px-4 py-3 font-medium">Açıklama ve Ekler</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#C4C9D4]/15">
              {filteredLogs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="px-4 py-8 text-center text-[#9CA3AF]">
                    Kriterlere uygun sistem hareketi bulunamadı.
                  </td>
                </tr>
              ) : (
                filteredLogs.map((log) => {
                  const isDeletion =
                    log.action_type.toLowerCase().includes('silindi') ||
                    log.description.toLowerCase().includes('silindi');
                  return (
                    <tr
                      key={log.id}
                      className={`align-top ${
                        isDeletion ? 'bg-rose-950/20 hover:bg-rose-950/30' : 'hover:bg-[#17131E]'
                      }`}
                    >
                      <td className="px-4 py-3 font-mono tabular-nums text-[#D1D5DB] whitespace-nowrap">
                        {log.event_date} {log.event_time}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-white">{log.actor_name}</div>
                        <div className="text-[11px] text-[#9CA3AF]">
                          @{log.actor_username} · {log.actor_title}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-[#D1D5DB]">
                        <div>{log.council_name}</div>
                        <div className="text-[11px] text-[#9CA3AF]">{log.unit_name}</div>
                      </td>
                      <td
                        className={`px-4 py-3 font-medium whitespace-nowrap ${
                          isDeletion ? 'text-rose-300' : 'text-[#EAECEF]'
                        }`}
                      >
                        {log.action_type}
                      </td>
                      <td className="px-4 py-3 text-[#E5E7EB] max-w-md">
                        <div>{log.description}</div>
                        {log.related_entity_type && (
                          <div className="text-[11px] text-[#9CA3AF] font-mono mt-0.5">
                            İlişki: {log.related_entity_type} #{log.related_entity_id}
                          </div>
                        )}
                        <AttachmentList attachments={log.attachments} />
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
};
