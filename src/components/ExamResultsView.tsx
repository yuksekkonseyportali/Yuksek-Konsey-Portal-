import React, { useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  ClipboardCheck,
  Eye,
  EyeOff,
  FileText,
  Phone,
  Plus,
  Search,
  Trash2,
  User,
} from 'lucide-react';
import type {
  Council,
  ExamName,
  ExamResult,
  FileAttachment,
  PortalUser,
  Unit,
} from '../types/portal';
import {
  createExamResult,
  formatDateTime,
  isHighAdminUser,
  listExamResults,
  softArchiveExamResult,
} from '../lib/portalStore';
import { AttachmentList, AttachmentUploader } from './AttachmentField';

interface ExamResultsViewProps {
  currentUser: PortalUser;
  councils: Council[];
  units: Unit[];
}

const EXAM_NAMES: ExamName[] = [
  'Birim Başkanlığı Sınavı',
  'Birim Üyeliği Sınavı',
  'Kurul Başkanlığı Sınavı',
];

export const ExamResultsView: React.FC<ExamResultsViewProps> = ({
  currentUser,
  councils,
  units,
}) => {
  const canAccess = isHighAdminUser(currentUser);
  const [results, setResults] = useState<ExamResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Form state ("Sınav Sonucu Ekle")
  const [examName, setExamName] = useState<ExamName>('Birim Başkanlığı Sınavı');
  const [firstName, setFirstName] = useState('');
  const [lastName, setLastName] = useState('');
  const [phone, setPhone] = useState('');
  const [birthDate, setBirthDate] = useState('');
  const [targetCouncilId, setTargetCouncilId] = useState('');
  const [targetUnitId, setTargetUnitId] = useState('');
  const [s1Correct, setS1Correct] = useState('0');
  const [s1Wrong, setS1Wrong] = useState('0');
  const [s2Correct, setS2Correct] = useState('0');
  const [s2Wrong, setS2Wrong] = useState('0');
  const [notes, setNotes] = useState('');
  const [attachments, setAttachments] = useState<FileAttachment[]>([]);
  const [saving, setSaving] = useState(false);

  // Filters
  const [search, setSearch] = useState('');
  const [examFilter, setExamFilter] = useState<string>('');
  const [showArchived, setShowArchived] = useState(false);

  // Soft-archive modal
  const [archivingExam, setArchivingExam] = useState<ExamResult | null>(null);
  const [archiveReason, setArchiveReason] = useState('');
  const [archivingBusy, setArchivingBusy] = useState(false);

  const loadExams = async () => {
    setLoading(true);
    setError('');
    try {
      const list = await listExamResults();
      setResults(list);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sınav sonuçları yüklenemedi.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (canAccess) {
      void loadExams();
    }
  }, [canAccess]);

  const filteredUnits = useMemo(
    () => (targetCouncilId ? units.filter((u) => u.council_id === targetCouncilId) : units),
    [units, targetCouncilId]
  );

  const filteredResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    return results.filter((item) => {
      if (!showArchived && item.is_archived === 1) return false;
      if (examFilter && item.exam_name !== examFilter) return false;
      if (q) {
        const hay = `${item.candidate_first_name} ${item.candidate_last_name} ${item.candidate_phone} ${item.exam_name} ${item.target_council_name} ${item.target_unit_name} ${item.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [results, showArchived, examFilter, search]);

  if (!canAccess) {
    return (
      <div className="rounded-xl border border-rose-500/30 bg-rose-950/20 p-6 text-center text-rose-200">
        Bu alan yalnızca En Üst Makam ve Yüksek İdare Kurulu yetkililerine açıktır.
      </div>
    );
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstName.trim() || !lastName.trim()) {
      setError('Aday isim ve soyismi zorunludur.');
      return;
    }
    setSaving(true);
    setError('');
    setNotice('');
    try {
      await createExamResult(currentUser, councils, units, {
        exam_name: examName,
        candidate_first_name: firstName,
        candidate_last_name: lastName,
        candidate_phone: phone,
        candidate_birth_date: birthDate,
        target_council_id: targetCouncilId,
        target_unit_id: targetUnitId,
        session1_correct: Number(s1Correct || 0),
        session1_wrong: Number(s1Wrong || 0),
        session2_correct: Number(s2Correct || 0),
        session2_wrong: Number(s2Wrong || 0),
        notes,
        attachment_ids: attachments.map((a) => a.id),
      });
      setNotice(`${firstName} ${lastName} adayının ${examName} sonucu kaydedildi.`);
      setFirstName('');
      setLastName('');
      setPhone('');
      setBirthDate('');
      setTargetCouncilId('');
      setTargetUnitId('');
      setS1Correct('0');
      setS1Wrong('0');
      setS2Correct('0');
      setS2Wrong('0');
      setNotes('');
      setAttachments([]);
      await loadExams();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sınav sonucu kaydedilemedi.');
    } finally {
      setSaving(false);
    }
  };

  const handleSoftArchive = async () => {
    if (!archivingExam) return;
    setArchivingBusy(true);
    setError('');
    try {
      await softArchiveExamResult(
        currentUser,
        archivingExam,
        archiveReason || 'Yetkili tarafından arşivlendi'
      );
      setNotice(
        `${archivingExam.candidate_first_name} ${archivingExam.candidate_last_name} sınav kaydı silindi olarak işaretlendi ve Sistem Hareketlerine işlendi.`
      );
      setArchivingExam(null);
      setArchiveReason('');
      await loadExams();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Arşivleme başarısız.');
    } finally {
      setArchivingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="rounded-2xl border border-purple-500/25 bg-gradient-to-br from-[#161124] to-[#0f0c18] p-5">
        <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-purple-300">
          <Award className="h-4 w-4 text-amber-300" />
          Üst Makam &amp; Yüksek İdare Kurulu Özel Modülü
        </div>
        <h2 className="mt-1 text-xl font-bold text-white">Sınav Sonuçları</h2>
        <p className="mt-1 text-xs text-slate-300">
          Birim Başkanlığı, Birim Üyeliği ve Kurul Başkanlığı sınav sonuçlarını, aday kimlik bilgilerini, 1. ve 2. oturum puanlarını ve PDF sınav belgelerini kalıcı olarak kaydedin.
        </p>
      </div>

      {error && (
        <div className="rounded-xl border border-rose-500/40 bg-rose-950/30 px-4 py-3 text-xs text-rose-200">
          {error}
        </div>
      )}
      {notice && (
        <div className="flex items-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-950/30 px-4 py-3 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Sınav Sonucu Ekle Form */}
        <form
          onSubmit={handleSubmit}
          className="space-y-4 rounded-2xl border border-purple-500/25 bg-[#120f1d] p-5 xl:col-span-5"
        >
          <div className="flex items-center gap-2 border-b border-white/10 pb-3">
            <Plus className="h-4 w-4 text-amber-300" />
            <h3 className="text-sm font-bold text-white">Sınav Sonucu Ekle</h3>
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Sınav İsmi *</label>
            <select
              value={examName}
              onChange={(e) => setExamName(e.target.value as ExamName)}
              className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
            >
              {EXAM_NAMES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Aday İsim *</label>
              <input
                type="text"
                required
                value={firstName}
                onChange={(e) => setFirstName(e.target.value)}
                placeholder="Örn: Ada"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Aday Soyisim *</label>
              <input
                type="text"
                required
                value={lastName}
                onChange={(e) => setLastName(e.target.value)}
                placeholder="Örn: Yılmaz"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Telefon Numarası</label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="+90 5XX XXX XX XX"
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Doğum Tarihi</label>
              <input
                type="date"
                value={birthDate}
                onChange={(e) => setBirthDate(e.target.value)}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Hedef Kurul (Opsiyonel)</label>
              <select
                value={targetCouncilId}
                onChange={(e) => {
                  setTargetCouncilId(e.target.value);
                  setTargetUnitId('');
                }}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
              >
                <option value="">Kurul Seçiniz</option>
                {councils.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Hedef Birim (Opsiyonel)</label>
              <select
                value={targetUnitId}
                onChange={(e) => {
                  const uid = e.target.value;
                  setTargetUnitId(uid);
                  const uObj = units.find((u) => u.id === uid);
                  if (uObj && !targetCouncilId) setTargetCouncilId(uObj.council_id);
                }}
                className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
              >
                <option value="">Birim Seçiniz</option>
                {filteredUnits.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* 1. ve 2. Oturum Puanları */}
          <div className="rounded-xl border border-amber-500/20 bg-black/30 p-3.5">
            <div className="mb-2 text-xs font-semibold text-amber-200">Oturum Doğru / Yanlış Sayıları</div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="mb-1 block text-[11px] text-emerald-300">1. Oturum Doğru</label>
                <input
                  type="number"
                  min={0}
                  value={s1Correct}
                  onChange={(e) => setS1Correct(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 text-xs tabular-nums text-slate-100 focus:border-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-rose-300">1. Oturum Yanlış</label>
                <input
                  type="number"
                  min={0}
                  value={s1Wrong}
                  onChange={(e) => setS1Wrong(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 text-xs tabular-nums text-slate-100 focus:border-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-emerald-300">2. Oturum Doğru</label>
                <input
                  type="number"
                  min={0}
                  value={s2Correct}
                  onChange={(e) => setS2Correct(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 text-xs tabular-nums text-slate-100 focus:border-purple-400 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-[11px] text-rose-300">2. Oturum Yanlış</label>
                <input
                  type="number"
                  min={0}
                  value={s2Wrong}
                  onChange={(e) => setS2Wrong(e.target.value)}
                  className="w-full rounded-lg border border-white/10 bg-black/50 px-3 py-1.5 text-xs tabular-nums text-slate-100 focus:border-purple-400 focus:outline-none"
                />
              </div>
            </div>
          </div>

          <AttachmentUploader
            attachments={attachments}
            onChange={setAttachments}
            category="sinav_sonucu"
            visibility="exam"
            currentUser={currentUser}
            label="Sınav PDF Ekleme"
            accept=".pdf,image/*"
          />

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Sınav Hakkında Notunuz</label>
            <textarea
              rows={3}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Komisyon değerlendirmesi, başarı durumu veya ek notlar..."
              className="w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
            />
          </div>

          <button
            type="submit"
            disabled={saving}
            className="inline-flex w-full items-center justify-center gap-2 rounded-lg bg-amber-500 px-4 py-2.5 text-xs font-semibold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <ClipboardCheck className="h-4 w-4" />
            {saving ? 'Kaydediliyor...' : 'Sınav Sonucunu Kaydet'}
          </button>
        </form>

        {/* Right: Sınav Sonuçları Listesi */}
        <div className="space-y-4 xl:col-span-7">
          <div className="flex flex-col gap-3 rounded-xl border border-purple-500/20 bg-[#120f1d] p-4 sm:flex-row sm:items-center">
            <div className="relative flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Aday adı, soyadı, telefon veya not ara..."
                className="w-full rounded-lg border border-white/10 bg-black/40 py-2 pl-9 pr-3 text-xs text-slate-100 placeholder-slate-500 focus:border-purple-400 focus:outline-none"
              />
            </div>
            <select
              value={examFilter}
              onChange={(e) => setExamFilter(e.target.value)}
              className="rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-purple-400 focus:outline-none"
            >
              <option value="">Tüm Sınav Türleri</option>
              {EXAM_NAMES.map((name) => (
                <option key={name} value={name}>
                  {name}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => setShowArchived((p) => !p)}
              className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-xs font-medium ${
                showArchived
                  ? 'border-amber-400/40 bg-amber-500/15 text-amber-200'
                  : 'border-white/10 bg-black/30 text-slate-300'
              }`}
            >
              {showArchived ? <Eye className="h-3.5 w-3.5" /> : <EyeOff className="h-3.5 w-3.5" />}
              Arşiv
            </button>
          </div>

          {loading ? (
            <div className="rounded-xl border border-purple-500/20 bg-[#120f1d] p-8 text-center text-xs text-slate-400">
              Sınav sonuçları yükleniyor...
            </div>
          ) : filteredResults.length === 0 ? (
            <div className="rounded-xl border border-purple-500/20 bg-[#120f1d] p-8 text-center text-xs text-slate-400">
              Seçili kriterlere uygun sınav sonucu bulunmuyor.
            </div>
          ) : (
            <div className="space-y-3">
              {filteredResults.map((exam) => {
                const totalCorrect = exam.session1_correct + exam.session2_correct;
                const totalQuestions =
                  exam.session1_correct +
                  exam.session1_wrong +
                  exam.session2_correct +
                  exam.session2_wrong;
                const accuracy =
                  totalQuestions > 0 ? Math.round((totalCorrect / totalQuestions) * 100) : 0;

                return (
                  <div
                    key={exam.id}
                    className={`rounded-2xl border p-4 ${
                      exam.is_archived === 1
                        ? 'border-rose-500/30 bg-rose-950/15 opacity-75'
                        : 'border-purple-500/25 bg-[#120f1d]'
                    }`}
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="rounded border border-amber-400/40 bg-amber-500/15 px-2 py-0.5 text-[11px] font-semibold text-amber-200">
                            {exam.exam_name}
                          </span>
                          {exam.target_council_name && (
                            <span className="rounded border border-purple-500/30 bg-purple-950/50 px-2 py-0.5 text-[11px] text-purple-200">
                              {exam.target_council_name}
                              {exam.target_unit_name ? ` / ${exam.target_unit_name}` : ''}
                            </span>
                          )}
                          {exam.is_archived === 1 && (
                            <span className="rounded border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[11px] text-rose-200">
                              Silindi İşaretli
                            </span>
                          )}
                        </div>
                        <h4 className="mt-2 flex items-center gap-2 text-base font-bold text-white">
                          <User className="h-4 w-4 text-purple-300" />
                          {exam.candidate_first_name} {exam.candidate_last_name}
                        </h4>
                      </div>
                      <div className="text-right">
                        <div className="text-xs text-slate-400">Toplam Başarı</div>
                        <div className="text-lg font-bold tabular-nums text-amber-300">
                          %{accuracy}
                        </div>
                      </div>
                    </div>

                    <div className="mt-2 flex flex-wrap gap-4 text-xs text-slate-300">
                      <span className="inline-flex items-center gap-1.5">
                        <Phone className="h-3.5 w-3.5 text-purple-400" />
                        {exam.candidate_phone || 'Telefon girilmedi'}
                      </span>
                      <span className="inline-flex items-center gap-1.5">
                        <Calendar className="h-3.5 w-3.5 text-purple-400" />
                        Doğum: {exam.candidate_birth_date || 'Belirtilmedi'}
                      </span>
                    </div>

                    <div className="mt-3 grid grid-cols-2 gap-3 rounded-xl border border-white/10 bg-black/30 p-3 text-xs">
                      <div>
                        <div className="text-[11px] text-slate-400">1. Oturum Sonucu</div>
                        <div className="mt-0.5 font-semibold tabular-nums">
                          <span className="text-emerald-300">{exam.session1_correct} Doğru</span>
                          <span className="mx-1.5 text-slate-500">/</span>
                          <span className="text-rose-300">{exam.session1_wrong} Yanlış</span>
                        </div>
                      </div>
                      <div>
                        <div className="text-[11px] text-slate-400">2. Oturum Sonucu</div>
                        <div className="mt-0.5 font-semibold tabular-nums">
                          <span className="text-emerald-300">{exam.session2_correct} Doğru</span>
                          <span className="mx-1.5 text-slate-500">/</span>
                          <span className="text-rose-300">{exam.session2_wrong} Yanlış</span>
                        </div>
                      </div>
                    </div>

                    {exam.notes && (
                      <div className="mt-3 flex items-start gap-2 rounded-lg border border-white/5 bg-black/25 p-2.5 text-xs text-slate-300">
                        <FileText className="mt-0.5 h-3.5 w-3.5 shrink-0 text-purple-400" />
                        <p className="whitespace-pre-wrap">{exam.notes}</p>
                      </div>
                    )}

                    {exam.attachments && exam.attachments.length > 0 && (
                      <div className="mt-3">
                        <AttachmentList attachments={exam.attachments} />
                      </div>
                    )}

                    {exam.is_archived === 1 && exam.archive_reason && (
                      <p className="mt-2 text-xs text-rose-300">
                        Arşivleyen: {exam.archived_by_name} · Sebep: {exam.archive_reason}
                      </p>
                    )}

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-white/10 pt-2.5 text-[11px] text-slate-400">
                      <span>
                        Ekleyen: {exam.author_name} · {formatDateTime(exam.created_at)}
                      </span>
                      {exam.is_archived === 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            setArchivingExam(exam);
                            setArchiveReason('');
                          }}
                          className="inline-flex items-center gap-1 rounded-lg border border-rose-500/30 bg-rose-950/30 px-2.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-900/40"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                          Silindi İşaretle
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Soft-Archive Modal */}
      {archivingExam && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
          <div className="w-full max-w-md rounded-2xl border border-rose-500/35 bg-[#120f1d] p-5 shadow-2xl">
            <h3 className="text-sm font-bold text-rose-200">Sınav Sonucunu Silindi İşaretle</h3>
            <p className="mt-2 text-xs text-slate-300">
              <span className="font-semibold text-white">
                {archivingExam.candidate_first_name} {archivingExam.candidate_last_name}
              </span>{' '}
              ({archivingExam.exam_name}) kaydı kalıcı olarak silinmeyecek, yalnızca arşivlenmiş olarak işaretlenip Sistem Hareketlerine kaydedilecektir.
            </p>
            <input
              type="text"
              value={archiveReason}
              onChange={(e) => setArchiveReason(e.target.value)}
              placeholder="Arşivleme sebebi (isteğe bağlı)"
              className="mt-3 w-full rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-xs text-slate-100 focus:border-rose-400 focus:outline-none"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setArchivingExam(null)}
                className="rounded-lg border border-white/15 px-3 py-1.5 text-xs text-slate-300 hover:bg-white/5"
              >
                İptal
              </button>
              <button
                type="button"
                onClick={handleSoftArchive}
                disabled={archivingBusy}
                className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 disabled:opacity-50"
              >
                {archivingBusy ? 'İşaretleniyor...' : 'Silindi İşaretle'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
