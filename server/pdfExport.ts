import { ZipArchive } from 'archiver';
import fs from 'fs';
import PDFDocument from 'pdfkit';

const TURKISH_MONTHS: Record<string, string> = {
  '01': 'Ocak',
  '02': 'Şubat',
  '03': 'Mart',
  '04': 'Nisan',
  '05': 'Mayıs',
  '06': 'Haziran',
  '07': 'Temmuz',
  '08': 'Ağustos',
  '09': 'Eylül',
  '10': 'Ekim',
  '11': 'Kasım',
  '12': 'Aralık',
};

export function formatMonthTitle(periodMonth: string, scopeLabel?: string): string {
  const scopeSuffix = scopeLabel ? ` — ${scopeLabel}` : '';
  if (!periodMonth || periodMonth === 'all') {
    return `Tüm Dönemler Yüksek Konsey Arşivi${scopeSuffix}`;
  }
  const [year, month] = periodMonth.split('-');
  const monthName = TURKISH_MONTHS[month] || month;
  return `${monthName} ${year} Yüksek Konsey Kayıtları${scopeSuffix}`;
}

export interface MonthlyArchiveData {
  periodMonth: string;
  scopeLabel: string;
  councilId: string | null;
  unitId: string | null;
  title: string;
  developments: Array<Record<string, unknown>>;
  auditReports: Array<Record<string, unknown>>;
  auditMinutes: Array<Record<string, unknown>>;
  directives: Array<Record<string, unknown>>;
  correspondence: Array<Record<string, unknown>>;
  sales: Array<Record<string, unknown>>;
  financialEntries: Array<Record<string, unknown>>;
  inventoryItems: Array<Record<string, unknown>>;
  marketingGoals: Array<Record<string, unknown>>;
  marketingStrategies: Array<Record<string, unknown>>;
  intelligenceReports: Array<Record<string, unknown>>;
  emergencies: Array<Record<string, unknown>>;
  tasks: Array<Record<string, unknown>>;
  archiveDocuments: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
  files: Array<Record<string, unknown>>;
}

function getFontPaths() {
  const regular = '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf';
  const bold = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf';
  const serif = '/usr/share/fonts/truetype/dejavu/DejaVuSerif-Bold.ttf';
  return {
    regular: fs.existsSync(regular) ? regular : 'Helvetica',
    bold: fs.existsSync(bold) ? bold : 'Helvetica-Bold',
    serif: fs.existsSync(serif) ? serif : 'Times-Bold',
  };
}

export function buildMonthlyPdfBuffer(data: MonthlyArchiveData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    const chunks: Buffer[] = [];
    doc.on('data', (chunk: Buffer) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    const fonts = getFontPaths();
    if (fonts.regular.endsWith('.ttf')) doc.registerFont('Regular', fonts.regular);
    if (fonts.bold.endsWith('.ttf')) doc.registerFont('Bold', fonts.bold);
    if (fonts.serif.endsWith('.ttf')) doc.registerFont('Serif', fonts.serif);

    const useRegular = fonts.regular.endsWith('.ttf') ? 'Regular' : 'Helvetica';
    const useBold = fonts.bold.endsWith('.ttf') ? 'Bold' : 'Helvetica-Bold';
    const useSerif = fonts.serif.endsWith('.ttf') ? 'Serif' : 'Times-Bold';

    const titleText = data.title || formatMonthTitle(data.periodMonth, data.scopeLabel);
    const developments = Array.isArray(data.developments) ? data.developments : [];
    const sales = Array.isArray(data.sales) ? data.sales : [];
    const auditReports = Array.isArray(data.auditReports) ? data.auditReports : [];
    const auditMinutes = Array.isArray(data.auditMinutes) ? data.auditMinutes : [];
    const financialEntries = Array.isArray(data.financialEntries) ? data.financialEntries : [];
    const inventoryItems = Array.isArray(data.inventoryItems) ? data.inventoryItems : [];
    const marketingGoals = Array.isArray(data.marketingGoals) ? data.marketingGoals : [];
    const marketingStrategies = Array.isArray(data.marketingStrategies) ? data.marketingStrategies : [];
    const intelligenceReports = Array.isArray(data.intelligenceReports) ? data.intelligenceReports : [];
    const emergencies = Array.isArray(data.emergencies) ? data.emergencies : [];
    const directives = Array.isArray(data.directives) ? data.directives : [];
    const correspondence = Array.isArray(data.correspondence) ? data.correspondence : [];
    const tasks = Array.isArray(data.tasks) ? data.tasks : [];
    const archiveDocuments = Array.isArray(data.archiveDocuments) ? data.archiveDocuments : [];
    const files = Array.isArray(data.files) ? data.files : [];
    const logs = Array.isArray(data.logs) ? data.logs : [];

    doc.font(useSerif).fontSize(18).fillColor('#5C1322').text('THE WITCHES COMMUNITY PORTAL');
    doc.moveDown(0.2);
    doc.font(useBold).fontSize(13).fillColor('#111111').text(titleText);
    doc
      .font(useRegular)
      .fontSize(9)
      .fillColor('#555555')
      .text(
        `Kapsam: ${data.scopeLabel || 'Genel'}  |  Oluşturulma: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`
      );
    doc.moveDown(0.8);
    doc.moveTo(48, doc.y).lineTo(547, doc.y).strokeColor('#C8A45D').lineWidth(1).stroke();
    doc.moveDown(0.8);

    const addSectionTitle = (label: string, count: number) => {
      if (doc.y > 700) doc.addPage();
      doc.moveDown(0.5);
      doc.font(useBold).fontSize(11).fillColor('#7C1D30').text(`${label} (${count} kayıt)`);
      doc.moveDown(0.25);
    };

    const addLine = (text: string) => {
      if (doc.y > 740) doc.addPage();
      doc.font(useRegular).fontSize(9).fillColor('#222222').text(text, { lineGap: 2 });
    };

    const totalIncome = financialEntries
      .filter((e) => e.entry_type === 'gelir')
      .reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const totalExpense = financialEntries
      .filter((e) => e.entry_type === 'gider')
      .reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const totalSales = sales.reduce((acc, s) => acc + Number(s.amount_received || 0), 0);

    doc.font(useBold).fontSize(10).fillColor('#111111').text('Kayıt Özeti');
    doc
      .font(useRegular)
      .fontSize(9)
      .fillColor('#222222')
      .text(
        `Gelişmeler: ${developments.length}  |  Satışlar: ${sales.length} (${totalSales.toFixed(2)} TL)  |  Denetim & Tutanak: ${auditReports.length + auditMinutes.length}`
      )
      .text(
        `Stok Kalemi: ${inventoryItems.length}  |  İstihbarat & Acil: ${intelligenceReports.length + emergencies.length}  |  Görevler: ${tasks.length}  |  Arşiv & Ekler: ${archiveDocuments.length} / ${files.length}`
      )
      .text(
        `Mali Özet — Toplam Gelir: ${totalIncome.toFixed(2)} TL  |  Toplam Gider: ${totalExpense.toFixed(2)} TL  |  Net Bakiye: ${(totalIncome - totalExpense).toFixed(2)} TL`
      );
    doc.moveDown(0.6);

    addSectionTitle('1. Kurul ve Birim Gelişmeleri', developments.length);
    for (const d of developments) {
      addLine(
        `• [${d.event_date || '-'}] ${d.council_name || ''} / ${d.unit_name || ''} — ${d.title || ''} (${d.author_name || '-'}): ${d.description || d.body_text || ''}`
      );
    }

    addSectionTitle('2. Satış ve Hizmet Kayıtları', sales.length);
    for (const s of sales) {
      addLine(
        `• [${s.sale_date || '-'}] ${s.unit_name || ''} — ${s.item_name || ''} (${s.quantity || 1} adet) | Alınan: ${Number(s.amount_received || 0).toFixed(2)} TL | Müşteri: ${s.customer_name || '-'} | Sorumlu: ${s.author_name || '-'}`
      );
    }

    addSectionTitle(
      '3. Denetim Raporları ve İcra Tutanakları',
      auditReports.length + auditMinutes.length
    );
    for (const r of auditReports) {
      addLine(
        `• [Rapor ${r.report_date || '-'}] ${r.title || ''} (${r.author_name || '-'}): ${r.description || r.body_text || ''}`
      );
    }
    for (const m of auditMinutes) {
      addLine(
        `• [Tutanak ${m.minute_date || '-'}] İlgili Rapor: ${m.report_title || '-'} — ${m.title || ''} (${m.author_name || '-'}): ${m.body_text || ''}`
      );
    }

    addSectionTitle(
      '4. Mali Kayıtlar ve Ürün Stokları',
      financialEntries.length + inventoryItems.length
    );
    for (const f of financialEntries) {
      addLine(
        `• [${f.entry_date || '-'}] ${String(f.entry_type || '').toUpperCase()} | ${f.source_or_place || ''} (${f.category || ''}) | ${Number(f.amount || 0).toFixed(2)} TL — ${f.description || ''}`
      );
    }
    for (const inv of inventoryItems) {
      addLine(
        `• [Stok ${inv.entry_date || '-'}] ${inv.unit_name || ''} — ${inv.product_name || ''} (${inv.category || '-'}): ${inv.stock_quantity ?? 0} adet | Birim Fiyat: ${Number(inv.unit_price || 0).toFixed(2)} TL`
      );
    }

    addSectionTitle(
      '5. Reklam Stratejileri, Hedefler ve Görevler',
      marketingGoals.length + marketingStrategies.length + tasks.length
    );
    for (const g of marketingGoals) {
      addLine(
        `• [Hedef ${g.period_month || '-'}] ${g.title || ''} — Durum: ${g.status || ''} (%${g.completion_rate ?? 0}) (${g.author_name || '-'})`
      );
    }
    for (const st of marketingStrategies) {
      addLine(`• [Strateji ${st.campaign_date || '-'}] ${st.title || ''} (${st.author_name || '-'}): ${st.description || ''}`);
    }
    for (const t of tasks) {
      addLine(
        `• [Görev ${t.start_date || '-'} -> ${t.due_date || '-'}] ${t.title || ''} — Sorumlu: ${t.assignee_name || '-'} | Durum: ${t.status || ''}`
      );
    }

    addSectionTitle(
      '6. İstihbarat Raporları ve Acil Bildiriler',
      intelligenceReports.length + emergencies.length
    );
    for (const ir of intelligenceReports) {
      addLine(
        `• [İstihbarat ${ir.report_date || '-'}] ${ir.source_unit_name || ''} — ${ir.title || ''} (${ir.author_name || '-'}): ${ir.body_text || ''}`
      );
    }
    for (const em of emergencies) {
      addLine(
        `• [ACİL ${String(em.published_at || '').slice(0, 10)}] ${em.title || ''} (${em.sender_name || '-'}) — Durum: ${em.status || ''}`
      );
    }

    addSectionTitle(
      '7. Talimatlar ve Kurullar Arası Yazışmalar',
      directives.length + correspondence.length
    );
    for (const dir of directives) {
      const target = dir.target_council_name || dir.target_unit_name || '-';
      addLine(
        `• [Talimat ${String(dir.created_at || '').slice(0, 10)}] ${dir.sender_name || '-'} -> ${target}: ${dir.title || ''}`
      );
    }
    for (const cor of correspondence) {
      addLine(
        `• [Yazışma ${String(cor.created_at || '').slice(0, 10)}] ${cor.sender_name || '-'} -> ${cor.recipient_council_name || '-'}: ${cor.title || ''}`
      );
    }

    addSectionTitle(
      '8. Dijital Arşiv Belgeleri ve Yüklenen Dosyalar',
      archiveDocuments.length + files.length
    );
    for (const ad of archiveDocuments) {
      const deletedNote = Number(ad.is_archived)
        ? ` [SİLİNDİ İŞARETLENDİ: ${ad.archived_by_name || 'Yetkili'} - ${ad.archived_at || ''} | Sebep: ${ad.archive_reason || '-'}]`
        : '';
      addLine(
        `• [Arşiv ${ad.doc_date || '-'}] ${ad.category || ''} — ${ad.title || ''} (${ad.uploader_name || '-'})${deletedNote}`
      );
    }
    for (const file of files) {
      addLine(
        `• [Dosya #${file.id || '-'}] ${file.original_name || 'dosya'} (${file.category || '-'}, ${file.size_bytes ?? 0} bayt) — ${file.created_at || ''}`
      );
    }

    if (logs.length > 0) {
      addSectionTitle('9. Sistem Hareketleri Günlüğü', logs.length);
      for (const log of logs.slice(0, 400)) {
        addLine(
          `• [${log.event_date || ''} ${log.event_time || ''}] ${log.actor_name || ''} (${log.actor_title || ''}) | ${log.council_name || ''} / ${log.unit_name || ''} | ${log.action_type || ''}: ${log.description || ''}`
        );
      }
    }

    doc.end();
  });
}

export async function streamMonthlyZipArchive(
  data: MonthlyArchiveData,
  outputStream: NodeJS.WritableStream,
  fileSlug?: string,
  fileBuffers?: Record<string, { original_name: string; buffer: Buffer }>
): Promise<void> {
  const pdfBuffer = await buildMonthlyPdfBuffer(data);
  const archive = new ZipArchive({ zlib: { level: 9 } });
  const baseName =
    fileSlug ||
    `${data.periodMonth || 'all'}_${data.unitId ? `Birim_${data.unitId}` : data.councilId ? `Kurul_${data.councilId}` : 'Toplu'}`;

  return new Promise((resolve, reject) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        resolve();
      }
    };
    archive.on('error', (err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
    outputStream.on('close', finish);
    outputStream.on('finish', finish);
    archive.pipe(outputStream);

    archive.append(pdfBuffer, { name: `${baseName}_Rapor.pdf` });
    archive.append(JSON.stringify(data, null, 2), {
      name: `${baseName}_Kayitlar.json`,
    });

    if (fileBuffers) {
      const addedNames = new Set<string>();
      for (const [fid, item] of Object.entries(fileBuffers)) {
        if (!item?.buffer || item.buffer.length === 0) continue;
        const safeOriginal = String(item.original_name || 'ek_dosya').replace(/[\\/]/g, '_');
        let entryName = `ekler/${fid}_${safeOriginal}`;
        if (addedNames.has(entryName)) {
          entryName = `ekler/${fid}_${Date.now()}_${safeOriginal}`;
        }
        addedNames.add(entryName);
        archive.append(item.buffer, { name: entryName });
      }
    }

    archive.finalize().then(finish).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}
