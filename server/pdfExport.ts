import { ZipArchive } from 'archiver';
import fs from 'fs';
import { PDFDocument as PdfLibDocument } from 'pdf-lib';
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
    const totalSales = sales
      .filter((s) => Number(s.is_archived || 0) === 0)
      .reduce((acc, s) => acc + Number(s.amount_received || 0), 0);

    doc.font(useBold).fontSize(10).fillColor('#111111').text('Kayıt Özeti');
    doc
      .font(useRegular)
      .fontSize(9)
      .fillColor('#222222')
      .text(
        `Gelişmeler: ${developments.length}  |  Satışlar: ${sales.filter((s) => Number(s.is_archived || 0) === 0).length} aktif (${totalSales.toFixed(2)} TL)  |  Denetim & Tutanak: ${auditReports.length + auditMinutes.length}`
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
      let deletedNote = '';
      if (Number(s.is_archived || 0) === 1) {
        const rawReason = String(s.archive_reason || '').trim();
        const upper = rawReason.toUpperCase();
        const statusTag = upper.startsWith('[İPTAL / İADE]') || upper.startsWith('[IPTAL / IADE]')
          ? 'İPTAL / İADE'
          : upper.startsWith('[HATALI SATIŞ]') || upper.startsWith('[HATALI SATIS]')
            ? 'HATALI SATIŞ'
            : 'SİLİNDİ';
        deletedNote = ` [${statusTag}: ${s.archived_by_name || 'Yetkili'} - ${String(s.archived_at || '').slice(0, 16).replace('T', ' ')} | Sebep: ${rawReason || '-'}]`;
      }
      addLine(
        `• [${s.sale_date || '-'}] ${s.unit_name || ''} — ${s.item_name || ''} (${s.quantity || 1} adet) | Alınan: ${Number(s.amount_received || 0).toFixed(2)} TL | Müşteri: ${s.customer_name || '-'} | Sorumlu: ${s.author_name || '-'}${deletedNote}`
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

export interface SaleExportPayload {
  id?: string;
  council_id?: string;
  council_name?: string;
  unit_id?: string;
  unit_name?: string;
  inventory_id?: string;
  item_name?: string;
  quantity?: number;
  customer_name?: string;
  customer_info?: string;
  listed_price?: number;
  amount_received?: number;
  sale_date?: string;
  appointment_date?: string;
  appointment_time?: string;
  description?: string;
  product_type?: string;
  ship_due_date?: string;
  shipping_status?: string;
  is_shipped?: number;
  shipped_at?: string;
  tracking_number?: string;
  is_completed?: number;
  completed_at?: string;
  completed_by_name?: string;
  author_uid?: string;
  author_name?: string;
  attachments?: Array<{
    id?: string;
    original_name?: string;
    mime_type?: string;
    size_bytes?: number;
    data_base64?: string;
  }>;
  is_archived?: number;
  archived_by_name?: string;
  archived_at?: string;
  archive_reason?: string;
  created_at?: string;
}

function formatSaleTL(amount: unknown): string {
  const num = Number(amount || 0);
  if (!Number.isFinite(num)) return '0,00 TL';
  return `${num.toLocaleString('tr-TR', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} TL`;
}

function formatProductType(productType: unknown): string {
  const val = String(productType || '').toLowerCase();
  if (val === 'fiziki') return 'Fiziki Ürün';
  if (val === 'dijital') return 'Dijital Ürün';
  if (val === 'hizmet') return 'Hizmet';
  return String(productType || '-');
}

function cleanFileSegment(raw: string, maxLen = 40): string {
  return String(raw || 'kayit')
    .replace(/[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, maxLen) || 'kayit';
}

export function buildSaleFileName(sale: SaleExportPayload, prefix?: string): string {
  const datePart = cleanFileSegment(sale.sale_date || 'tarihsiz', 20);
  const customerPart = cleanFileSegment(sale.customer_name || 'musteri', 28);
  const itemPart = cleanFileSegment(sale.item_name || 'satis', 28);
  const idPart = cleanFileSegment(String(sale.id || '').slice(0, 8), 12);
  const parts = [prefix, 'Satis_Belgesi', datePart, customerPart, itemPart, idPart].filter(
    Boolean
  );
  return `${parts.join('_')}.pdf`;
}

function isPdfExportAttachment(att: { mime_type?: string; original_name?: string }): boolean {
  const mime = String(att.mime_type || '').toLowerCase();
  const name = String(att.original_name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

function isImageExportAttachment(att: { mime_type?: string; original_name?: string }): boolean {
  const mime = String(att.mime_type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const name = String(att.original_name || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/i.test(name);
}

export async function buildSingleSalePdfBuffer(sale: SaleExportPayload): Promise<Buffer> {
  const attList = Array.isArray(sale.attachments) ? sale.attachments : [];
  const imageAttachments = attList.filter(isImageExportAttachment);
  const pdfAttachments = attList.filter((a) => isPdfExportAttachment(a) && Boolean(a.data_base64));

  const basePdfBuffer = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({
      margins: { top: 38, bottom: 26, left: 44, right: 44 },
      size: 'A4',
    });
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

    const pageLeft = 44;
    const pageWidth = doc.page.width - pageLeft * 2; // 507 on A4
    const pageBottom = doc.page.height - 48;
    const gap = 10;

    // Header Banner
    const headerTop = doc.y;
    doc.roundedRect(pageLeft, headerTop, pageWidth, 74, 8).fill('#46034D');
    doc
      .font(useSerif)
      .fontSize(17)
      .fillColor('#FFFFFF')
      .text('THE WITCHES COMMUNITY PORTAL', pageLeft + 18, headerTop + 14, {
        width: pageWidth - 36,
      });
    doc
      .font(useBold)
      .fontSize(11)
      .fillColor('#EAECEF')
      .text('SATIŞ VE HİZMET KAYIT BELGESİ', pageLeft + 18, headerTop + 37, {
        width: pageWidth - 36,
      });
    const createdStr = sale.created_at
      ? String(sale.created_at).slice(0, 19).replace('T', ' ')
      : new Date().toISOString().slice(0, 19).replace('T', ' ');
    doc
      .font(useRegular)
      .fontSize(8)
      .fillColor('#D1D5DB')
      .text(
        `Kayıt No: ${sale.id || '-'}   |   Kayıt Zamanı: ${createdStr}   |   Birim: ${sale.unit_name || '-'}`,
        pageLeft + 18,
        headerTop + 55,
        { width: pageWidth - 36 }
      );

    doc.y = headerTop + 84;

    const ensureSpace = (neededHeight: number) => {
      if (doc.y + neededHeight > pageBottom) {
        doc.addPage();
        doc.y = 38;
      }
    };

    const drawSectionHeading = (title: string) => {
      ensureSpace(30);
      doc.moveDown(0.2);
      const y = doc.y;
      doc.rect(pageLeft, y, 4, 14).fill('#680571');
      doc
        .font(useBold)
        .fontSize(10.2)
        .fillColor('#46034D')
        .text(title, pageLeft + 11, y + 1, { width: pageWidth - 11 });
      doc.y = y + 19;
    };

    const drawFieldBox = (
      x: number,
      y: number,
      width: number,
      label: string,
      value: string,
      minHeight = 42,
      options?: { highlight?: boolean; valueColor?: string; valueSize?: number }
    ): number => {
      const padX = 11;
      const padY = 8;
      const innerWidth = width - padX * 2;
      const valText = value && value.trim().length > 0 ? value.trim() : '-';
      const valSize = options?.valueSize ?? 10;

      doc.font(useBold).fontSize(7.2);
      const labelH = doc.heightOfString(label.toUpperCase(), { width: innerWidth });
      doc.font(options?.highlight ? useBold : useRegular).fontSize(valSize);
      const valH = doc.heightOfString(valText, { width: innerWidth, lineGap: 2 });
      const boxH = Math.max(minHeight, padY + labelH + 4 + valH + padY);

      doc
        .roundedRect(x, y, width, boxH, 5)
        .fillAndStroke(options?.highlight ? '#F6EFF7' : '#FAFAFC', options?.highlight ? '#680571' : '#D5D8E0');

      doc
        .font(useBold)
        .fontSize(7.2)
        .fillColor('#6B7280')
        .text(label.toUpperCase(), x + padX, y + padY, { width: innerWidth });

      doc
        .font(options?.highlight ? useBold : useRegular)
        .fontSize(valSize)
        .fillColor(options?.valueColor || '#111827')
        .text(valText, x + padX, y + padY + labelH + 4, {
          width: innerWidth,
          lineGap: 2,
        });

      return boxH;
    };

    const drawFieldRow = (
      fields: Array<{
        label: string;
        value: string;
        weight?: number;
        highlight?: boolean;
        valueColor?: string;
        valueSize?: number;
      }>
    ) => {
      const totalWeight = fields.reduce((acc, f) => acc + (f.weight ?? 1), 0);
      const totalGap = gap * (fields.length - 1);
      const usableW = pageWidth - totalGap;

      // Measure required height first
      let rowH = 36;
      for (const f of fields) {
        const w = (usableW * (f.weight ?? 1)) / totalWeight;
        const innerW = w - 22;
        const valText = f.value && f.value.trim().length > 0 ? f.value.trim() : '-';
        doc.font(useBold).fontSize(7.2);
        const lh = doc.heightOfString(f.label.toUpperCase(), { width: innerW });
        doc.font(f.highlight ? useBold : useRegular).fontSize(f.valueSize ?? 10);
        const vh = doc.heightOfString(valText, { width: innerW, lineGap: 2 });
        rowH = Math.max(rowH, 7 + lh + 3 + vh + 7);
      }

      ensureSpace(rowH + 6);
      const rowY = doc.y;
      let cursorX = pageLeft;

      for (const f of fields) {
        const w = (usableW * (f.weight ?? 1)) / totalWeight;
        drawFieldBox(cursorX, rowY, w, f.label, f.value, rowH, {
          highlight: f.highlight,
          valueColor: f.valueColor,
          valueSize: f.valueSize,
        });
        cursorX += w + gap;
      }

      doc.y = rowY + rowH + 6;
    };

    // Deleted / refunded / mistaken notice banner if soft-deleted
    if (Number(sale.is_archived || 0) === 1) {
      const delAt = sale.archived_at
        ? String(sale.archived_at).slice(0, 19).replace('T', ' ')
        : '-';
      const rawReason = String(sale.archive_reason || '').trim();
      const upper = rawReason.toUpperCase();
      let headline = 'BU SATIŞ KAYDI SİLİNMİŞTİR (ARŞİVDE KORUNMAKTADIR)';
      let fillHex = '#FDECEC';
      let strokeHex = '#B91C1C';
      let textHex = '#991B1B';
      let cleanReason = rawReason.replace(/^\[SATI(?:Ş|S) S(?:İ|I)L\]\s*/i, '').trim();
      if (upper.startsWith('[İPTAL / İADE]') || upper.startsWith('[IPTAL / IADE]')) {
        headline = 'BU SATIŞ İPTAL / İADE EDİLMİŞTİR (ARŞİVDE KORUNMAKTADIR)';
        fillHex = '#FEF3C7';
        strokeHex = '#B45309';
        textHex = '#92400E';
        cleanReason = rawReason.replace(/^\[(?:İ|I)PTAL\s*\/\s*(?:İ|I)ADE\]\s*/i, '').trim();
      } else if (upper.startsWith('[HATALI SATIŞ]') || upper.startsWith('[HATALI SATIS]')) {
        headline = 'BU KAYIT HATALI SATIŞ OLARAK SİLİNMİŞTİR (ARŞİVDE KORUNMAKTADIR)';
        fillHex = '#F3E8FF';
        strokeHex = '#7E22CE';
        textHex = '#6B21A8';
        cleanReason = rawReason.replace(/^\[HATALI SATI(?:Ş|S)\]\s*/i, '').trim();
      }
      const delText = `${headline}  •  İşlem Yapan: ${sale.archived_by_name || 'Yetkili'}  •  Tarih: ${delAt}${cleanReason ? `  •  Sebep: ${cleanReason}` : ''}`;
      doc.font(useBold).fontSize(8.5);
      const bh = Math.max(30, doc.heightOfString(delText, { width: pageWidth - 24 }) + 16);
      doc.roundedRect(pageLeft, doc.y, pageWidth, bh, 5).fillAndStroke(fillHex, strokeHex);
      doc
        .font(useBold)
        .fontSize(8.5)
        .fillColor(textHex)
        .text(delText, pageLeft + 12, doc.y + 8, { width: pageWidth - 24 });
      doc.y += bh + 8;
    }

    // 1. Genel Satış & Kurumsal Bilgiler
    drawSectionHeading('1. Genel Satış ve Birim Bilgileri');
    drawFieldRow([
      { label: 'Satış Kayıt No', value: String(sale.id || '-'), weight: 1.1 },
      { label: 'Satış Tarihi', value: String(sale.sale_date || '-'), weight: 0.8 },
      {
        label: 'Randevu Tarihi / Saati',
        value: sale.appointment_date
          ? `${sale.appointment_date}${sale.appointment_time ? ` · ${sale.appointment_time}` : ''}`
          : 'Belirtilmedi',
        weight: 1.1,
      },
    ]);
    drawFieldRow([
      { label: 'Bağlı Kurul', value: String(sale.council_name || sale.council_id || '-') },
      { label: 'Satışı Yapan Birim', value: String(sale.unit_name || sale.unit_id || '-') },
      {
        label: 'Tamamlanma Durumu',
        value:
          Number(sale.is_completed || 0) === 1
            ? `Tamamlandı${sale.completed_by_name ? ` (${sale.completed_by_name})` : ''}${sale.completed_at ? ` · ${String(sale.completed_at).slice(0, 16).replace('T', ' ')}` : ''}`
            : 'Tamamlanmadı / Bekliyor',
        highlight: Number(sale.is_completed || 0) === 1,
        valueColor: Number(sale.is_completed || 0) === 1 ? '#166534' : '#92400E',
      },
    ]);

    // 2. Ürün / Hizmet ve Ücret Bilgileri
    drawSectionHeading('2. Ürün / Hizmet ve Ücret Bilgileri');
    drawFieldRow([
      {
        label: 'Ürün veya Hizmet Adı',
        value: String(sale.item_name || '-'),
        weight: 1.6,
        highlight: true,
        valueSize: 11,
      },
      { label: 'Ürün Türü', value: formatProductType(sale.product_type), weight: 0.8 },
      { label: 'Satılan Adet', value: String(sale.quantity ?? 1), weight: 0.6 },
    ]);
    drawFieldRow([
      {
        label: 'Liste / Normal Fiyatı',
        value: formatSaleTL(sale.listed_price ?? sale.amount_received),
      },
      {
        label: 'Ödenen Ücret / Alınan Tutar',
        value: formatSaleTL(sale.amount_received),
        highlight: true,
        valueColor: '#46034D',
        valueSize: 12,
      },
    ]);

    // 3. Müşteri Bilgileri
    drawSectionHeading('3. Müşteri Bilgileri');
    drawFieldRow([
      {
        label: 'Müşteri İsim Soyisim',
        value: String(sale.customer_name || '-'),
        highlight: true,
        valueSize: 10.5,
      },
    ]);
    drawFieldRow([
      {
        label: 'Müşteri Bilgileri (İletişim, Adres veya Özel Notlar)',
        value: sale.customer_info ? String(sale.customer_info) : 'Girilmedi',
      },
    ]);

    // 4. Açıklama ve Notlar
    drawSectionHeading('4. Satış Açıklaması ve Notlar');
    drawFieldRow([
      {
        label: 'Açıklama',
        value: sale.description ? String(sale.description) : 'Açıklama girilmedi',
      },
    ]);

    // 5. Kargo ve Teslimat Bilgileri
    const hasShipping =
      String(sale.product_type || '').toLowerCase() === 'fiziki' ||
      Boolean(sale.ship_due_date || sale.shipped_at || sale.tracking_number);

    drawSectionHeading('5. Kargo ve Teslimat Bilgileri');
    if (hasShipping) {
      drawFieldRow([
        { label: 'Kargo Durumu', value: String(sale.shipping_status || 'Yeni sipariş') },
        {
          label: 'Hedef Kargo Tarihi',
          value: sale.ship_due_date ? String(sale.ship_due_date) : 'Belirtilmedi',
        },
        {
          label: 'Kargoya Verildi mi?',
          value: Number(sale.is_shipped) === 1 ? 'Evet (Kargoya Verildi)' : 'Hayır',
        },
      ]);
      drawFieldRow([
        {
          label: 'Kargoya Veriliş Tarihi',
          value: sale.shipped_at ? String(sale.shipped_at).slice(0, 19).replace('T', ' ') : '-',
        },
        {
          label: 'Kargo Takip Numarası',
          value: sale.tracking_number ? String(sale.tracking_number) : '-',
        },
      ]);
    } else {
      drawFieldRow([
        {
          label: 'Teslimat Bilgisi',
          value: 'Bu kayıt hizmet / dijital ürün olduğundan fiziki kargo takibi bulunmamaktadır.',
        },
      ]);
    }

    // 6. Kayıt Yetkilisi ve Ekli Dosyalar
    drawSectionHeading('6. Kayıt Yetkilisi ve Ekli Belgeler');
    drawFieldRow([
      { label: 'Kaydı Oluşturan Yetkili', value: String(sale.author_name || '-') },
      { label: 'Sisteme Kayıt Zamanı', value: createdStr },
    ]);

    const nonVisualAttachments = attList.filter(
      (a) => !isImageExportAttachment(a) && !isPdfExportAttachment(a)
    );
    const attText =
      attList.length > 0
        ? attList
            .map((a, idx) => {
              const kindLabel = isImageExportAttachment(a)
                ? 'Fotoğraf — aşağıda görsel olarak eklendi'
                : isPdfExportAttachment(a)
                  ? a.data_base64
                    ? 'PDF Belge — sonraki sayfalarda sayfa sayfa eklendi'
                    : 'PDF Belge'
                  : 'Dosya';
              const sizeKb = a.size_bytes
                ? ` · ${Math.max(1, Math.round(Number(a.size_bytes) / 1024))} KB`
                : '';
              return `${idx + 1}. ${a.original_name || 'Ek Dosya'} (${kindLabel}${sizeKb})`;
            })
            .join('\n')
        : 'Bu satış kaydına eklenmiş fotoğraf veya belge bulunmamaktadır.';

    drawFieldRow([{ label: `Ekli Fotoğraf ve Belgeler (${attList.length})`, value: attText }]);

    if (nonVisualAttachments.length > 0 && (imageAttachments.length > 0 || pdfAttachments.length > 0)) {
      drawFieldRow([
        {
          label: 'Not',
          value: 'Görsel (fotoğraf) ekleri ve PDF belgeleri aşağıda sırasıyla sayfa sayfa yer almaktadır.',
        },
      ]);
    }

    if (sale.inventory_id) {
      drawFieldRow([{ label: 'Bağlı Stok Ürün Kodu', value: String(sale.inventory_id) }]);
    }

    // Footer on summary section
    ensureSpace(34);
    doc.moveDown(0.6);
    doc
      .moveTo(pageLeft, doc.y)
      .lineTo(pageLeft + pageWidth, doc.y)
      .strokeColor('#D5D8E0')
      .lineWidth(0.75)
      .stroke();
    doc.moveDown(0.4);
    doc
      .font(useRegular)
      .fontSize(7.8)
      .fillColor('#6B7280')
      .text(
        `Bu belge The Witches Community Portal üzerinden oluşturulmuştur. Belge Oluşturma Zamanı: ${new Date().toISOString().slice(0, 19).replace('T', ' ')} UTC`,
        pageLeft,
        doc.y,
        { width: pageWidth, align: 'center' }
      );

    // Embedded Photo Pages (actual photos, not just names)
    for (let i = 0; i < imageAttachments.length; i++) {
      const imgAtt = imageAttachments[i];
      if (!imgAtt.data_base64) continue;
      doc.addPage();
      doc.y = 44;

      // Subtle purple header bar for the photo page
      doc.roundedRect(pageLeft, 44, pageWidth, 34, 6).fill('#46034D');
      doc
        .font(useBold)
        .fontSize(10.5)
        .fillColor('#FFFFFF')
        .text(
          `Ek Fotoğraf ${i + 1} / ${imageAttachments.length}: ${imgAtt.original_name || 'Fotoğraf'}`,
          pageLeft + 14,
          55,
          { width: pageWidth - 28, lineBreak: false, ellipsis: true }
        );

      const frameTop = 88;
      const frameHeight = doc.page.height - frameTop - 72;
      doc
        .roundedRect(pageLeft, frameTop, pageWidth, frameHeight, 6)
        .fillAndStroke('#FAFAFC', '#D5D8E0');

      try {
        const rawBuf = Buffer.from(imgAtt.data_base64, 'base64');
        doc.image(rawBuf, pageLeft + 14, frameTop + 14, {
          fit: [pageWidth - 28, frameHeight - 28],
          align: 'center',
          valign: 'center',
        });
      } catch {
        doc
          .font(useRegular)
          .fontSize(10)
          .fillColor('#6B7280')
          .text(
            `Bu görsel dosyası PDF içine doğrudan yerleştirilemedi: ${imgAtt.original_name || 'Fotoğraf'}`,
            pageLeft + 24,
            frameTop + frameHeight / 2 - 12,
            { width: pageWidth - 48, align: 'center' }
          );
      }

      doc
        .font(useRegular)
        .fontSize(7.8)
        .fillColor('#6B7280')
        .text(
          `Satış Kayıt No: ${sale.id || '-'}   |   Müşteri: ${sale.customer_name || '-'}   |   ${imgAtt.original_name || 'Fotoğraf'}`,
          pageLeft,
          doc.page.height - 54,
          { width: pageWidth, align: 'center', lineBreak: false, ellipsis: true }
        );
    }

    doc.end();
  });

  // Merge attached PDF documents page-by-page using pdf-lib
  if (pdfAttachments.length === 0) {
    return basePdfBuffer;
  }

  try {
    const mergedDoc = await PdfLibDocument.load(basePdfBuffer);
    let appendedAny = false;

    for (const pdfAtt of pdfAttachments) {
      if (!pdfAtt.data_base64) continue;
      try {
        const attBuf = Buffer.from(pdfAtt.data_base64, 'base64');
        const srcDoc = await PdfLibDocument.load(attBuf, { ignoreEncryption: true });
        const pageIndices = srcDoc.getPageIndices();
        if (pageIndices.length > 0) {
          const copiedPages = await mergedDoc.copyPages(srcDoc, pageIndices);
          for (const page of copiedPages) {
            mergedDoc.addPage(page);
          }
          appendedAny = true;
        }
      } catch (err) {
        console.warn('Could not merge PDF attachment into sale PDF:', pdfAtt.original_name, err);
      }
    }

    if (!appendedAny) return basePdfBuffer;
    const mergedBytes = await mergedDoc.save();
    return Buffer.from(mergedBytes);
  } catch (err) {
    console.warn('PDF merge failed, returning base sale PDF:', err);
    return basePdfBuffer;
  }
}

export async function streamSalesZipArchive(
  sales: SaleExportPayload[],
  outputStream: NodeJS.WritableStream,
  scopeLabel?: string
): Promise<void> {
  const archive = new ZipArchive({ zlib: { level: 9 } });

  const buffers: Array<{ name: string; buffer: Buffer }> = [];
  const usedNames = new Set<string>();
  for (let i = 0; i < sales.length; i++) {
    const sale = sales[i];
    const pdfBuffer = await buildSingleSalePdfBuffer(sale);
    const idxPrefix = String(i + 1).padStart(3, '0');
    let name = buildSaleFileName(sale, idxPrefix);
    if (usedNames.has(name)) {
      name = name.replace(/\.pdf$/i, `_${i + 1}.pdf`);
    }
    usedNames.add(name);
    buffers.push({ name, buffer: pdfBuffer });
  }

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

    const folderSlug = cleanFileSegment(scopeLabel || 'Satis_Belgeleri', 40);
    for (const item of buffers) {
      archive.append(item.buffer, { name: `${folderSlug}/${item.name}` });
    }

    archive.finalize().then(finish).catch((err) => {
      if (!settled) {
        settled = true;
        reject(err);
      }
    });
  });
}

