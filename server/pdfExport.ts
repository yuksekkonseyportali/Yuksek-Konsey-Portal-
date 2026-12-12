import { ZipArchive } from 'archiver';
import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import { db, UPLOAD_DIR } from './db.ts';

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

export function formatMonthTitle(periodMonth: string): string {
  const [year, month] = periodMonth.split('-');
  const monthName = TURKISH_MONTHS[month] || month;
  return `${monthName} ${year} Yüksek Konsey Kayıtları`;
}

export interface MonthlyArchiveData {
  periodMonth: string;
  title: string;
  developments: Array<Record<string, unknown>>;
  auditReports: Array<Record<string, unknown>>;
  auditMinutes: Array<Record<string, unknown>>;
  directives: Array<Record<string, unknown>>;
  correspondence: Array<Record<string, unknown>>;
  sales: Array<Record<string, unknown>>;
  financialEntries: Array<Record<string, unknown>>;
  intelligenceReports: Array<Record<string, unknown>>;
  emergencies: Array<Record<string, unknown>>;
  logs: Array<Record<string, unknown>>;
  files: Array<Record<string, unknown>>;
}

export function collectMonthlyArchiveData(periodMonth: string): MonthlyArchiveData {
  const likePrefix = `${periodMonth}%`;

  const developments = db
    .prepare(
      `SELECT d.*, c.name AS council_name, u.name AS unit_name
       FROM developments d
       JOIN councils c ON c.id = d.council_id
       JOIN units u ON u.id = d.unit_id
       WHERE d.event_date LIKE ? OR substr(d.created_at, 1, 7) = ?
       ORDER BY d.created_at DESC`
    )
    .all(likePrefix, periodMonth) as Array<Record<string, unknown>>;

  const auditReports = db
    .prepare(
      `SELECT r.*, c.name AS council_name, u.name AS unit_name
       FROM audit_reports r
       JOIN councils c ON c.id = r.council_id
       JOIN units u ON u.id = r.unit_id
       WHERE r.report_date LIKE ? OR substr(r.created_at, 1, 7) = ?
       ORDER BY r.created_at DESC`
    )
    .all(likePrefix, periodMonth) as Array<Record<string, unknown>>;

  const auditMinutes = db
    .prepare(
      `SELECT m.*, r.title AS report_title
       FROM audit_minutes m
       JOIN audit_reports r ON r.id = m.report_id
       WHERE m.minute_date LIKE ? OR substr(m.created_at, 1, 7) = ?
       ORDER BY m.created_at DESC`
    )
    .all(likePrefix, periodMonth) as Array<Record<string, unknown>>;

  const directives = db
    .prepare(
      `SELECT d.*, tc.name AS target_council_name, tu.name AS target_unit_name
       FROM directives d
       LEFT JOIN councils tc ON tc.id = d.target_council_id
       LEFT JOIN units tu ON tu.id = d.target_unit_id
       WHERE substr(d.created_at, 1, 7) = ?
       ORDER BY d.created_at DESC`
    )
    .all(periodMonth) as Array<Record<string, unknown>>;

  const correspondence = db
    .prepare(
      `SELECT m.*, rc.name AS recipient_council_name
       FROM correspondence m
       JOIN councils rc ON rc.id = m.recipient_council_id
       WHERE substr(m.created_at, 1, 7) = ?
       ORDER BY m.created_at DESC`
    )
    .all(periodMonth) as Array<Record<string, unknown>>;

  const sales = db
    .prepare(
      `SELECT s.*, c.name AS council_name, u.name AS unit_name
       FROM sales s
       JOIN councils c ON c.id = s.council_id
       JOIN units u ON u.id = s.unit_id
       WHERE s.sale_date LIKE ? OR substr(s.created_at, 1, 7) = ?
       ORDER BY s.created_at DESC`
    )
    .all(likePrefix, periodMonth) as Array<Record<string, unknown>>;

  const financialEntries = db
    .prepare(
      `SELECT f.*, c.name AS related_council_name, u.name AS related_unit_name
       FROM financial_entries f
       LEFT JOIN councils c ON c.id = f.related_council_id
       LEFT JOIN units u ON u.id = f.related_unit_id
       WHERE f.period_month = ?
       ORDER BY f.entry_date DESC`
    )
    .all(periodMonth) as Array<Record<string, unknown>>;

  const intelligenceReports = db
    .prepare(
      `SELECT * FROM intelligence_reports
       WHERE report_date LIKE ? OR substr(created_at, 1, 7) = ?
       ORDER BY created_at DESC`
    )
    .all(likePrefix, periodMonth) as Array<Record<string, unknown>>;

  const emergencies = db
    .prepare(
      `SELECT * FROM emergency_broadcasts
       WHERE substr(published_at, 1, 7) = ?
       ORDER BY published_at DESC`
    )
    .all(periodMonth) as Array<Record<string, unknown>>;

  const logs = db
    .prepare(
      `SELECT * FROM high_council_logs
       WHERE substr(event_date, 1, 7) = ?
       ORDER BY id DESC`
    )
    .all(periodMonth) as Array<Record<string, unknown>>;

  const files = db
    .prepare(
      `SELECT * FROM files
       WHERE substr(created_at, 1, 7) = ?
       ORDER BY created_at DESC`
    )
    .all(periodMonth) as Array<Record<string, unknown>>;

  return {
    periodMonth,
    title: formatMonthTitle(periodMonth),
    developments,
    auditReports,
    auditMinutes,
    directives,
    correspondence,
    sales,
    financialEntries,
    intelligenceReports,
    emergencies,
    logs,
    files,
  };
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

    // Header
    doc.font(useSerif).fontSize(18).fillColor('#5C1322').text('THE WITCHES COMMUNITY PORTAL');
    doc.moveDown(0.2);
    doc.font(useBold).fontSize(14).fillColor('#111111').text(data.title);
    doc
      .font(useRegular)
      .fontSize(9)
      .fillColor('#555555')
      .text(`Oluşturulma Tarihi: ${new Date().toISOString().slice(0, 19).replace('T', ' ')}`);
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

    // Summary metrics
    const totalIncome = data.financialEntries
      .filter((e) => e.entry_type === 'gelir')
      .reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const totalExpense = data.financialEntries
      .filter((e) => e.entry_type === 'gider')
      .reduce((acc, e) => acc + Number(e.amount || 0), 0);
    const totalSales = data.sales.reduce((acc, s) => acc + Number(s.amount_received || 0), 0);

    doc.font(useBold).fontSize(10).fillColor('#111111').text('Dönem Özeti');
    doc
      .font(useRegular)
      .fontSize(9)
      .fillColor('#222222')
      .text(
        `Gelişmeler: ${data.developments.length}  |  Denetim Raporları: ${data.auditReports.length}  |  Tutanaklar: ${data.auditMinutes.length}  |  Satışlar: ${data.sales.length} (${totalSales.toFixed(2)} TL)`
      )
      .text(
        `Talimatlar: ${data.directives.length}  |  Yazışmalar: ${data.correspondence.length}  |  Acil Bildiriler: ${data.emergencies.length}  |  İşlem Kayıtları: ${data.logs.length}`
      )
      .text(
        `Mali Özet — Toplam Gelir: ${totalIncome.toFixed(2)} TL  |  Toplam Gider: ${totalExpense.toFixed(2)} TL  |  Net Bakiye: ${(totalIncome - totalExpense).toFixed(2)} TL`
      );
    doc.moveDown(0.6);

    addSectionTitle('1. Kurul ve Birim Gelişmeleri', data.developments.length);
    for (const d of data.developments) {
      addLine(
        `• [${d.event_date}] ${d.council_name} / ${d.unit_name} — ${d.title} (${d.author_name}): ${d.description || d.body_text || ''}`
      );
    }

    addSectionTitle('2. Denetim Raporları ve İcra Tutanakları', data.auditReports.length + data.auditMinutes.length);
    for (const r of data.auditReports) {
      addLine(`• [Rapor ${r.report_date}] ${r.title} (${r.author_name}): ${r.description || r.body_text || ''}`);
    }
    for (const m of data.auditMinutes) {
      addLine(`• [Tutanak ${m.minute_date}] İlgili Rapor: ${m.report_title} — ${m.title} (${m.author_name})`);
    }

    addSectionTitle('3. Satış Kayıtları', data.sales.length);
    for (const s of data.sales) {
      addLine(
        `• [${s.sale_date}] ${s.unit_name} — ${s.item_name} (${s.quantity} adet) | Alınan: ${Number(s.amount_received || 0).toFixed(2)} TL | Sorumlu: ${s.author_name}`
      );
    }

    addSectionTitle('4. Mali Kayıtlar (Gelir & Gider)', data.financialEntries.length);
    for (const f of data.financialEntries) {
      addLine(
        `• [${f.entry_date}] ${String(f.entry_type).toUpperCase()} | ${f.source_or_place} (${f.category}) | ${Number(f.amount || 0).toFixed(2)} TL — ${f.description}`
      );
    }

    addSectionTitle('5. Talimatlar ve Kurullar Arası Yazışmalar', data.directives.length + data.correspondence.length);
    for (const dir of data.directives) {
      const target = dir.target_council_name || dir.target_unit_name || '-';
      addLine(`• [Talimat ${String(dir.created_at).slice(0, 10)}] ${dir.sender_name} -> ${target}: ${dir.title}`);
    }
    for (const cor of data.correspondence) {
      addLine(
        `• [Yazışma ${String(cor.created_at).slice(0, 10)}] ${cor.sender_name} -> ${cor.recipient_council_name}: ${cor.title}`
      );
    }

    addSectionTitle('6. İstihbarat ve Acil Durum Bildirileri', data.intelligenceReports.length + data.emergencies.length);
    for (const ir of data.intelligenceReports) {
      addLine(`• [İstihbarat ${ir.report_date}] ${ir.source_unit_name} — ${ir.title} (${ir.author_name})`);
    }
    for (const em of data.emergencies) {
      addLine(`• [ACİL ${String(em.published_at).slice(0, 10)}] ${em.title} (${em.sender_name}) — Durum: ${em.status}`);
    }

    addSectionTitle('7. Yüklenen Belgeler ve Dosya Listesi', data.files.length);
    for (const file of data.files) {
      addLine(`• #${file.id} ${file.original_name} (${file.category}, ${file.size_bytes} bayt) — ${file.created_at}`);
    }

    addSectionTitle('8. Kullanıcı Hareketleri ve Sistem İşlem Günlüğü', data.logs.length);
    for (const log of data.logs.slice(0, 200)) {
      addLine(
        `• [${log.event_date} ${log.event_time}] ${log.actor_name} (${log.actor_title}) | ${log.council_name} / ${log.unit_name} | ${log.action_type}: ${log.description}`
      );
    }

    doc.end();
  });
}

export async function streamMonthlyZipArchive(
  data: MonthlyArchiveData,
  outputStream: NodeJS.WritableStream
): Promise<void> {
  const pdfBuffer = await buildMonthlyPdfBuffer(data);
  const archive = new ZipArchive({ zlib: { level: 9 } });

  return new Promise((resolve, reject) => {
    archive.on('error', reject);
    outputStream.on('close', resolve);
    archive.pipe(outputStream);

    archive.append(pdfBuffer, { name: `${data.periodMonth}_Yuksek_Konsey_Raporu.pdf` });
    archive.append(JSON.stringify(data, null, 2), {
      name: `${data.periodMonth}_Ham_Kayitlar.json`,
    });

    const addedNames = new Set<string>();
    for (const file of data.files) {
      const storedName = String(file.stored_name || '');
      const originalName = String(file.original_name || storedName);
      if (!storedName) continue;
      const resolved = path.resolve(UPLOAD_DIR, storedName);
      if (!resolved.startsWith(UPLOAD_DIR + path.sep)) continue;
      if (fs.existsSync(resolved)) {
        let entryName = `ekler/${file.id}_${originalName.replace(/[\\/]/g, '_')}`;
        if (addedNames.has(entryName)) {
          entryName = `ekler/${file.id}_${Date.now()}_${originalName.replace(/[\\/]/g, '_')}`;
        }
        addedNames.add(entryName);
        archive.file(resolved, { name: entryName });
      }
    }

    archive.finalize().then(() => resolve()).catch(reject);
  });
}
