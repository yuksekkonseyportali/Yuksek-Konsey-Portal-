import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import type {
  AssistantMessage,
  AssistantProfile,
  AssistantThread,
  AssistantToolAction,
  Council,
  DirectoryUser,
  FileAttachment,
  MarketingGoalItem,
  PortalUser,
  ProvinceEventStatus,
  Unit,
} from '../types/portal';
import { db, handleFirestoreError, OperationType } from './firebase';
import {
  createAuditReport,
  createDevelopment,
  createFinancialEntry,
  createIntelligenceReport,
  createMarketingGoal,
  createPersonalNote,
  createProvinceEvent,
  createSale,
  createTask,
  generateDocId,
  hydrateAttachments,
  isFullViewerUser,
  isHighAdminUser,
  isQueenUser,
  listAllPersonalNotesForQueen,
  listAuditReports,
  listCorrespondence,
  listDevelopments,
  listDirectives,
  listExamResults,
  listFinancialEntries,
  listIntelligenceReports,
  listMarketingData,
  listMyPersonalNotes,
  listProvinceEvents,
  listProvinceOrganizations,
  listSales,
  listTasks,
  sendCorrespondence,
  sendDirectives,
  tsToIso,
  uploadFilesToFirestore,
} from './portalStore';

export const ASSISTANT_VOICE_OPTIONS = [
  { id: 'Kore', label: 'Kore (Sıcak & Dengeli Kadın)' },
  { id: 'Zephyr', label: 'Zephyr (Canlı & Modern)' },
  { id: 'Puck', label: 'Puck (Doğal & Enerjik)' },
  { id: 'Charon', label: 'Charon (Derin & Otoriter)' },
  { id: 'Fenrir', label: 'Fenrir (Güçlü & Net)' },
] as const;

export const DEFAULT_ASSISTANT_NAME = 'Aylin';
export const DEFAULT_ASSISTANT_VOICE = 'Kore';

// =========================================================================
// FIRESTORE CRUD: PROFILES, THREADS, IMMUTABLE MESSAGES
// =========================================================================

export async function getAssistantProfile(uid: string): Promise<AssistantProfile | null> {
  try {
    const snap = await getDoc(doc(db, 'assistant_profiles', uid));
    if (!snap.exists()) return null;
    const raw = snap.data();
    return {
      uid: String(raw.uid || uid),
      assistant_name: String(raw.assistant_name || DEFAULT_ASSISTANT_NAME),
      voice_name: String(raw.voice_name || DEFAULT_ASSISTANT_VOICE),
      persona_style: String(raw.persona_style || ''),
      owner_name: String(raw.owner_name || ''),
      owner_title: String(raw.owner_title || ''),
      updated_at: tsToIso(raw.updated_at),
    };
  } catch (err) {
    // Allow graceful default if profile not created yet
    const msg = err instanceof Error ? err.message : '';
    if (msg.toLowerCase().includes('not-found')) return null;
    return null;
  }
}

export async function saveAssistantProfile(
  user: PortalUser,
  patch: { assistant_name: string; voice_name: string; persona_style?: string }
): Promise<AssistantProfile> {
  const cleanName = (patch.assistant_name.trim() || DEFAULT_ASSISTANT_NAME).slice(0, 60);
  const cleanVoice = (patch.voice_name.trim() || DEFAULT_ASSISTANT_VOICE).slice(0, 40);
  const cleanStyle = String(patch.persona_style || '').trim().slice(0, 400);
  const ownerName = (user.full_name || user.username || 'Yetkili').slice(0, 150);
  const ownerTitle = (user.custom_title || user.role_title || '').slice(0, 150);

  try {
    const ref = doc(db, 'assistant_profiles', user.uid);
    await setDoc(ref, {
      uid: user.uid,
      assistant_name: cleanName,
      voice_name: cleanVoice,
      persona_style: cleanStyle,
      owner_name: ownerName,
      owner_title: ownerTitle,
      updated_at: serverTimestamp(),
    });
    return {
      uid: user.uid,
      assistant_name: cleanName,
      voice_name: cleanVoice,
      persona_style: cleanStyle,
      owner_name: ownerName,
      owner_title: ownerTitle,
      updated_at: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `assistant_profiles/${user.uid}`);
  }
}

export async function listAllAssistantProfilesForQueen(
  queenUser: PortalUser
): Promise<AssistantProfile[]> {
  if (!isQueenUser(queenUser)) {
    throw new Error('Diğer yetkililerin asistan profillerine yalnızca Cadıların Kraliçesi erişebilir.');
  }
  try {
    const snap = await getDocs(query(collection(db, 'assistant_profiles'), limit(300)));
    return snap.docs.map((d) => {
      const raw = d.data();
      return {
        uid: String(raw.uid || d.id),
        assistant_name: String(raw.assistant_name || DEFAULT_ASSISTANT_NAME),
        voice_name: String(raw.voice_name || DEFAULT_ASSISTANT_VOICE),
        persona_style: String(raw.persona_style || ''),
        owner_name: String(raw.owner_name || ''),
        owner_title: String(raw.owner_title || ''),
        updated_at: tsToIso(raw.updated_at),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'assistant_profiles');
  }
}

export async function listAssistantThreads(
  user: PortalUser,
  inspectUid?: string | 'ALL'
): Promise<AssistantThread[]> {
  try {
    let q;
    if (inspectUid === 'ALL' && isQueenUser(user)) {
      q = query(collection(db, 'assistant_threads'), limit(600));
    } else if (inspectUid && inspectUid !== user.uid) {
      if (!isQueenUser(user)) {
        throw new Error('Başka bir yetkilinin sohbetlerine erişim yetkiniz bulunmuyor.');
      }
      q = query(
        collection(db, 'assistant_threads'),
        where('owner_uid', '==', inspectUid),
        limit(300)
      );
    } else {
      q = query(
        collection(db, 'assistant_threads'),
        where('owner_uid', '==', user.uid),
        limit(300)
      );
    }

    const snap = await getDocs(q);
    const items: AssistantThread[] = snap.docs.map((d) => {
      const raw = d.data();
      return {
        id: String(raw.id || d.id),
        owner_uid: String(raw.owner_uid || ''),
        owner_name: String(raw.owner_name || 'Yetkili'),
        owner_title: String(raw.owner_title || ''),
        owner_scope: String(raw.owner_scope || ''),
        title: String(raw.title || 'Yeni Sohbet'),
        mode: raw.mode === 'voice' || raw.mode === 'video' ? raw.mode : 'text',
        is_archived: Number(raw.is_archived || 0),
        message_count: Number(raw.message_count || 0),
        last_message_preview: String(raw.last_message_preview || ''),
        created_at: tsToIso(raw.created_at),
        updated_at: tsToIso(raw.updated_at),
      };
    });
    return items.sort((a, b) => (b.updated_at || b.created_at).localeCompare(a.updated_at || a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'assistant_threads');
  }
}

export async function createAssistantThread(
  user: PortalUser,
  params?: { title?: string; mode?: 'text' | 'voice' | 'video' }
): Promise<AssistantThread> {
  const id = generateDocId('athr');
  const title = (params?.title?.trim() || 'Yeni Sohbet').slice(0, 200);
  const mode: 'text' | 'voice' | 'video' =
    params?.mode === 'voice' || params?.mode === 'video' ? params.mode : 'text';
  const ownerName = (user.full_name || user.username || 'Yetkili').slice(0, 150);
  const ownerTitle = (user.custom_title || user.role_title || '').slice(0, 150);
  const nowIso = new Date().toISOString();

  try {
    await setDoc(doc(db, 'assistant_threads', id), {
      id,
      owner_uid: user.uid,
      owner_name: ownerName,
      owner_title: ownerTitle,
      owner_scope: user.scope,
      title,
      mode,
      is_archived: 0,
      message_count: 0,
      last_message_preview: '',
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    return {
      id,
      owner_uid: user.uid,
      owner_name: ownerName,
      owner_title: ownerTitle,
      owner_scope: user.scope,
      title,
      mode,
      is_archived: 0,
      message_count: 0,
      last_message_preview: '',
      created_at: nowIso,
      updated_at: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `assistant_threads/${id}`);
  }
}

export async function updateAssistantThread(
  threadId: string,
  patch: {
    title?: string;
    mode?: 'text' | 'voice' | 'video';
    is_archived?: number;
    message_count?: number;
    last_message_preview?: string;
  }
): Promise<void> {
  const payload: Record<string, unknown> = {
    updated_at: serverTimestamp(),
  };
  if (patch.title !== undefined) payload.title = (patch.title.trim() || 'Sohbet').slice(0, 200);
  if (patch.mode !== undefined) payload.mode = patch.mode;
  if (patch.is_archived !== undefined) payload.is_archived = patch.is_archived ? 1 : 0;
  if (patch.message_count !== undefined) payload.message_count = Math.max(0, Math.min(100000, Math.round(patch.message_count)));
  if (patch.last_message_preview !== undefined) {
    payload.last_message_preview = patch.last_message_preview.replace(/\s+/g, ' ').trim().slice(0, 280);
  }
  try {
    await updateDoc(doc(db, 'assistant_threads', threadId), payload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `assistant_threads/${threadId}`);
  }
}

export async function listAssistantMessages(
  threadId: string,
  ownerUid: string
): Promise<AssistantMessage[]> {
  try {
    const q = query(
      collection(db, 'assistant_messages'),
      where('thread_id', '==', threadId),
      where('owner_uid', '==', ownerUid),
      limit(500)
    );
    const snap = await getDocs(q);
    const list: AssistantMessage[] = await Promise.all(
      snap.docs.map(async (d) => {
        const raw = d.data();
        const attachments = await hydrateAttachments(raw.attachment_ids);
        return {
          id: String(raw.id || d.id),
          thread_id: String(raw.thread_id || threadId),
          owner_uid: String(raw.owner_uid || ownerUid),
          role:
            raw.role === 'assistant' || raw.role === 'system_tool' ? raw.role : 'user',
          content_text: String(raw.content_text || ''),
          input_mode:
            raw.input_mode === 'voice_dictation' ||
            raw.input_mode === 'voice_live' ||
            raw.input_mode === 'video_live'
              ? raw.input_mode
              : 'text',
          attachment_ids: Array.isArray(raw.attachment_ids)
            ? (raw.attachment_ids as string[])
            : [],
          attachments,
          tool_actions: Array.isArray(raw.tool_actions)
            ? (raw.tool_actions as AssistantToolAction[])
            : [],
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return list.sort((a, b) => a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'assistant_messages');
  }
}

export async function appendAssistantMessage(
  user: PortalUser,
  thread: AssistantThread,
  payload: {
    role: 'user' | 'assistant' | 'system_tool';
    content_text: string;
    input_mode: 'text' | 'voice_dictation' | 'voice_live' | 'video_live';
    attachment_ids?: string[];
    attachments?: FileAttachment[];
    tool_actions?: AssistantToolAction[];
    bumpThreadTitle?: string;
    nextMessageCount?: number;
    threadMode?: 'text' | 'voice' | 'video';
  }
): Promise<AssistantMessage> {
  const id = generateDocId('amsg');
  const safeText = String(payload.content_text || '').slice(0, 60000);
  const safeAttIds = (payload.attachment_ids || []).slice(0, 20);
  const safeActions = (payload.tool_actions || []).slice(0, 20).map((a) => ({
    name: String(a.name || '').slice(0, 100),
    summary: String(a.summary || '').slice(0, 400),
    ok: Boolean(a.ok),
  }));

  try {
    await setDoc(doc(db, 'assistant_messages', id), {
      id,
      thread_id: thread.id,
      owner_uid: user.uid,
      role: payload.role,
      content_text: safeText,
      input_mode: payload.input_mode,
      attachment_ids: safeAttIds,
      tool_actions: safeActions,
      created_at: serverTimestamp(),
    });

    const preview = safeText.replace(/\s+/g, ' ').trim().slice(0, 200) || (safeAttIds.length > 0 ? '[Dosya/Kayıt]' : '');
    await updateAssistantThread(thread.id, {
      ...(payload.bumpThreadTitle ? { title: payload.bumpThreadTitle } : {}),
      ...(payload.threadMode ? { mode: payload.threadMode } : {}),
      message_count: payload.nextMessageCount ?? thread.message_count + 1,
      last_message_preview: preview,
    });

    return {
      id,
      thread_id: thread.id,
      owner_uid: user.uid,
      role: payload.role,
      content_text: safeText,
      input_mode: payload.input_mode,
      attachment_ids: safeAttIds,
      attachments: payload.attachments || [],
      tool_actions: safeActions,
      created_at: new Date().toISOString(),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `assistant_messages/${id}`);
  }
}

export async function uploadAssistantBlob(
  user: PortalUser,
  blob: Blob,
  filename: string,
  mimeType: string
): Promise<FileAttachment> {
  const file = new File([blob], filename, { type: mimeType || blob.type || 'application/octet-stream' });
  const uploaded = await uploadFilesToFirestore(
    [file],
    {
      category: 'assistant_attachment',
      visibility: 'private_assistant',
      council_id: user.council_id || '',
      unit_id: user.unit_id || '',
    },
    user
  );
  if (!uploaded[0]) {
    throw new Error('Dosya yüklenemedi.');
  }
  return uploaded[0];
}

export function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType });
}

export async function fileToBase64(file: File): Promise<string> {
  const buf = await file.arrayBuffer();
  const bytes = new Uint8Array(buf);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

// =========================================================================
// SCOPED PORTAL SNAPSHOT (STRICTLY RESPECTS USER'S RBAC)
// =========================================================================

async function safeCall<T>(fn: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fn();
  } catch {
    return fallback;
  }
}

export async function buildScopedPortalSnapshot(
  user: PortalUser,
  councils: Council[],
  units: Unit[],
  directory: DirectoryUser[]
): Promise<Record<string, unknown>> {
  const isQueen = isQueenUser(user);
  const isFull = isFullViewerUser(user);
  const month = new Date().toISOString().slice(0, 7);

  const visibleCouncils = isFull
    ? councils
    : user.council_id
      ? councils.filter((c) => c.id === user.council_id)
      : [];
  const visibleUnits = isFull
    ? units
    : user.scope === 'council_chair' && user.council_id
      ? units.filter((u) => u.council_id === user.council_id)
      : user.unit_id
        ? units.filter((u) => u.id === user.unit_id)
        : [];

  const marketingUnit = units.find((u) => u.slug === 'reklam-ve-kampanya' || u.name.toLowerCase().includes('reklam'));
  const budgetUnit = units.find((u) => u.slug === 'butce-ve-kaynak' || u.name.toLowerCase().includes('bütçe'));

  const [
    sales,
    developments,
    tasks,
    directives,
    correspondence,
    myNotes,
    orgs,
    events,
    marketingData,
    finData,
    audits,
    intel,
    exams,
    queenNotes,
    queenThreads,
  ] = await Promise.all([
    safeCall(() => listSales(user), []),
    safeCall(() => listDevelopments(user), []),
    safeCall(() => listTasks(user), []),
    safeCall(() => listDirectives(user), []),
    safeCall(() => listCorrespondence(user), []),
    safeCall(() => listMyPersonalNotes(user), []),
    safeCall(() => listProvinceOrganizations(), []),
    safeCall(() => listProvinceEvents(user), []),
    marketingUnit
      ? safeCall(() => listMarketingData(user, marketingUnit.id, marketingUnit.council_id), {
          goals: [],
          strategies: [],
        })
      : Promise.resolve({ goals: [], strategies: [] }),
    budgetUnit
      ? safeCall(() => listFinancialEntries(user, budgetUnit.id, budgetUnit.council_id, month), {
          entries: [],
          allEntries: [],
          periods: [],
        })
      : Promise.resolve({ entries: [], allEntries: [], periods: [] }),
    safeCall(() => listAuditReports(user), []),
    safeCall(() => listIntelligenceReports(user, {}), []),
    isHighAdminUser(user) ? safeCall(() => listExamResults(), []) : Promise.resolve([]),
    isQueen ? safeCall(() => listAllPersonalNotesForQueen(user), []) : Promise.resolve([]),
    isQueen ? safeCall(() => listAssistantThreads(user, 'ALL'), []) : Promise.resolve([]),
  ]);

  const activeSales = sales.filter((s) => Number(s.is_archived || 0) === 0);
  const currentMonthSales = activeSales.filter((s) => String(s.sale_date || '').startsWith(month));

  const snapshot: Record<string, unknown> = {
    today: new Date().toISOString().slice(0, 10),
    current_month: month,
    councils: visibleCouncils.map((c) => ({ id: c.id, name: c.name })),
    units: visibleUnits.map((u) => ({ id: u.id, name: u.name, council_id: u.council_id, council_name: u.council_name })),
    directory: directory
      .filter((d) => Number(d.is_active) === 1 && Number(d.is_archived) === 0)
      .slice(0, 120)
      .map((d) => ({
        uid: d.uid,
        name: d.full_name,
        title: d.custom_title || d.role_title,
        scope: d.scope,
        council_name: councils.find((c) => c.id === d.council_id)?.name || '',
        unit_name: units.find((u) => u.id === d.unit_id)?.name || '',
      })),
    summary_metrics: {
      active_sales_this_month_count: currentMonthSales.length,
      active_sales_this_month_total_tl: currentMonthSales.reduce((a, b) => a + Number(b.amount_received || 0), 0),
      open_tasks_count: tasks.filter((t) => t.status !== 'Tamamlandı').length,
      developments_count: developments.length,
      active_organizations_count: orgs.filter((o) => o.status === 'aktif').length,
      province_events_count: events.filter((e) => Number(e.is_archived || 0) === 0).length,
      financial_income_this_month_tl: finData.entries
        .filter((e) => e.entry_type === 'gelir')
        .reduce((a, b) => a + Number(b.amount || 0), 0),
      financial_expense_this_month_tl: finData.entries
        .filter((e) => e.entry_type === 'gider')
        .reduce((a, b) => a + Number(b.amount || 0), 0),
    },
    recent_sales: activeSales.slice(0, 25).map((s) => ({
      id: s.id,
      date: s.sale_date,
      unit: s.unit_name,
      item: s.item_name,
      qty: s.quantity,
      customer: s.customer_name,
      amount_tl: s.amount_received,
      completed: Number(s.is_completed || 0) === 1,
    })),
    recent_developments: developments.slice(0, 15).map((d) => ({
      date: d.event_date,
      unit: d.unit_name,
      title: d.title,
      author: d.author_name,
      description: String(d.description || '').slice(0, 140),
    })),
    tasks: tasks.slice(0, 25).map((t) => ({
      title: t.title,
      assignee: t.assignee_name,
      due_date: t.due_date,
      status: t.status,
    })),
    marketing_goals: marketingData.goals.slice(0, 20).map((g) => ({
      type: g.goal_type || 'aylik',
      period: g.period_month,
      title: g.title,
      status: g.status,
      completion_rate: g.completion_rate,
      assigned_unit: g.assigned_unit_name || g.unit_name,
      items_count: Array.isArray(g.items) ? g.items.length : 0,
    })),
    recent_financial_entries: finData.entries.slice(0, 20).map((f) => ({
      date: f.entry_date,
      type: f.entry_type,
      place: f.source_or_place,
      category: f.category,
      amount_tl: f.amount,
      province: f.related_province_name || '',
    })),
    recent_directives: directives.slice(0, 12).map((d) => ({
      title: d.title,
      from: d.sender_name,
      target: d.target_unit_name || d.target_council_name,
    })),
    recent_correspondence: correspondence.slice(0, 10).map((c) => ({
      title: c.title,
      from: c.sender_name,
      to: c.recipient_council_name,
    })),
    my_personal_notes: myNotes.slice(0, 15).map((n) => ({
      page: n.page_number,
      title: n.title,
      preview: String(n.body_text || '').slice(0, 160),
    })),
    province_events: events.filter((e) => Number(e.is_archived || 0) === 0).slice(0, 12).map((e) => ({
      title: e.title,
      date: e.event_date,
      provinces: e.province_names.join(', '),
      status: e.status,
    })),
    audit_reports: audits.slice(0, 10).map((r) => ({
      date: r.report_date,
      title: r.title,
      unit: r.unit_name,
    })),
    intelligence_reports: intel.slice(0, 10).map((r) => ({
      date: r.report_date,
      title: r.title,
      unit: r.source_unit_name,
    })),
  };

  if (isHighAdminUser(user) && exams.length > 0) {
    snapshot.recent_exam_results = exams.filter((e) => e.is_archived === 0).slice(0, 15).map((e) => ({
      exam: e.exam_name,
      candidate: `${e.candidate_first_name} ${e.candidate_last_name}`,
      unit: e.target_unit_name,
      status: e.exam_status || 'Tamamlandı',
      s1_correct: e.session1_correct,
      s2_correct: e.session2_correct,
    }));
  }

  if (isQueen) {
    snapshot.queen_all_notes_overview = queenNotes.slice(0, 30).map((n) => ({
      owner: n.owner_name,
      page: n.page_number,
      title: n.title,
      preview: String(n.body_text || '').slice(0, 100),
    }));
    snapshot.queen_assistant_threads_overview = queenThreads.slice(0, 30).map((t) => ({
      owner: t.owner_name,
      title: t.title,
      mode: t.mode,
      messages: t.message_count,
      preview: t.last_message_preview,
      updated_at: t.updated_at,
    }));
  }

  return snapshot;
}

// =========================================================================
// CLIENT-SIDE RBAC-ENFORCED TOOL EXECUTOR
// =========================================================================

function resolveUnit(
  user: PortalUser,
  units: Unit[],
  unitIdArg?: unknown,
  fallbackPredicate?: (u: Unit) => boolean
): Unit | undefined {
  const id = String(unitIdArg || '').trim();
  if (id) {
    const exact = units.find((u) => u.id === id);
    if (exact) return exact;
    const byName = units.find((u) => u.name.toLowerCase().includes(id.toLowerCase()));
    if (byName) return byName;
  }
  if (fallbackPredicate) {
    const matched = units.find(fallbackPredicate);
    if (matched) return matched;
  }
  if (user.unit_id) {
    const own = units.find((u) => u.id === user.unit_id);
    if (own) return own;
  }
  return units[0];
}

export async function executeAssistantAction(
  user: PortalUser,
  actionName: string,
  args: Record<string, unknown>,
  councils: Council[],
  units: Unit[],
  directory: DirectoryUser[]
): Promise<{ ok: boolean; summary: string; data?: unknown }> {
  const today = new Date().toISOString().slice(0, 10);

  try {
    switch (actionName) {
      case 'create_sale': {
        const unit = resolveUnit(user, units, args.unit_id);
        if (!unit) return { ok: false, summary: 'Satış için uygun birim bulunamadı.' };
        const itemName = String(args.item_name || '').trim();
        const customerName = String(args.customer_name || '').trim();
        const amount = Number(args.amount_received ?? 0);
        if (!itemName || !customerName) {
          return { ok: false, summary: 'Satış için ürün/hizmet adı ve müşteri adı gereklidir.' };
        }
        const productType =
          args.product_type === 'fiziki' || args.product_type === 'dijital' || args.product_type === 'hizmet'
            ? args.product_type
            : 'hizmet';
        await createSale(user, unit, {
          item_name: itemName,
          quantity: Number(args.quantity || 1),
          customer_name: customerName,
          customer_info: String(args.customer_info || ''),
          listed_price: Number(args.listed_price ?? amount),
          amount_received: amount,
          sale_date: String(args.sale_date || today),
          appointment_date: String(args.appointment_date || ''),
          appointment_time: String(args.appointment_time || ''),
          description: String(args.description || ''),
          product_type: productType,
          ship_due_date: '',
          shipping_status: 'Yeni sipariş',
          is_shipped: false,
          shipped_at: '',
          tracking_number: '',
          attachment_ids: [],
        });
        return {
          ok: true,
          summary: `Satış eklendi · ${unit.name} · ${itemName} (${amount.toFixed(2)} TL)`,
        };
      }

      case 'create_development': {
        const unit = resolveUnit(user, units, args.unit_id);
        if (!unit) return { ok: false, summary: 'Gelişme için uygun birim bulunamadı.' };
        const title = String(args.title || '').trim();
        await createDevelopment(user, unit, {
          title,
          description: String(args.description || ''),
          body_text: String(args.body_text || args.description || ''),
          event_date: String(args.event_date || today),
          attachment_ids: [],
        });
        return { ok: true, summary: `Gelişme kaydedildi · ${unit.name} · ${title}` };
      }

      case 'create_financial_entry': {
        const unit = resolveUnit(
          user,
          units,
          args.unit_id,
          (u) => u.slug === 'butce-ve-kaynak' || u.name.toLowerCase().includes('bütçe')
        );
        if (!unit) return { ok: false, summary: 'Bütçe birimi bulunamadı.' };
        const entryType = args.entry_type === 'gider' ? 'gider' : 'gelir';
        const amount = Number(args.amount ?? 0);
        const place = String(args.source_or_place || '').trim();
        await createFinancialEntry(user, unit, councils, units, {
          entry_type: entryType,
          source_or_place: place,
          category: String(args.category || (entryType === 'gelir' ? 'Gelir' : 'Gider')),
          description: String(args.description || ''),
          amount,
          entry_date: String(args.entry_date || today),
          related_council_id: String(args.related_council_id || ''),
          related_unit_id: String(args.related_unit_id || ''),
          related_province_code: String(args.related_province_code || ''),
          attachment_ids: [],
        });
        return {
          ok: true,
          summary: `Mali kayıt (${entryType}) · ${place} · ${amount.toFixed(2)} TL`,
        };
      }

      case 'create_marketing_goal': {
        const unit = resolveUnit(
          user,
          units,
          args.unit_id,
          (u) => u.slug === 'reklam-ve-kampanya' || u.name.toLowerCase().includes('reklam')
        );
        if (!unit) return { ok: false, summary: 'Reklam ve Kampanya birimi bulunamadı.' };
        const goalType = args.goal_type === 'yillik' ? 'yillik' : 'aylik';
        const targetYear = String(args.target_year || today.slice(0, 4)).slice(0, 4);
        const periodMonth =
          goalType === 'yillik'
            ? `${targetYear}-YIL`
            : String(args.period_month || today.slice(0, 7)).slice(0, 7);
        const relCouncil = councils.find((c) => c.id === String(args.assigned_council_id || ''));
        const relUnit = units.find((u) => u.id === String(args.assigned_unit_id || ''));
        const items: MarketingGoalItem[] = Array.isArray(args.items)
          ? args.items
              .map((it, idx) => ({
                id: `item_${idx + 1}`,
                text: String(it || '').trim().slice(0, 400),
                completed: false,
              }))
              .filter((it) => it.text.length > 0)
          : [];
        const title = String(args.title || '').trim();
        await createMarketingGoal(user, unit, {
          goal_type: goalType,
          target_year: targetYear,
          period_month: periodMonth,
          title,
          description: String(args.description || ''),
          start_date: String(args.start_date || today),
          duration_label: String(args.duration_label || (goalType === 'yillik' ? 'Yıllık' : 'Aylık')),
          target_date: String(args.target_date || today),
          assigned_council_id: relCouncil?.id || '',
          assigned_council_name: relCouncil?.name || '',
          assigned_unit_id: relUnit?.id || '',
          assigned_unit_name: relUnit?.name || '',
          items,
          status: String(args.status || 'Planlandı'),
          completion_rate: 0,
        });
        return {
          ok: true,
          summary: `${goalType === 'yillik' ? 'Yıllık' : 'Aylık'} hedef eklendi · ${title}`,
        };
      }

      case 'create_task': {
        const uid = String(args.assignee_uid || '').trim();
        const nameQuery = String(args.assignee_name || '').trim().toLowerCase();
        const assignee =
          (uid ? directory.find((d) => d.uid === uid) : undefined) ||
          (nameQuery
            ? directory.find((d) => d.full_name.toLowerCase().includes(nameQuery))
            : undefined);
        if (!assignee) {
          return {
            ok: false,
            summary: 'Görev atanacak kişi dizinde bulunamadı. Lütfen tam adını veya UID bilgisini netleştirin.',
          };
        }
        const taskItems = Array.isArray(args.items)
          ? args.items.map((x) => ({ text: String(x || '').trim() })).filter((x) => x.text)
          : [];
        const title = String(args.title || '').trim();
        await createTask(user, councils, units, assignee, {
          title,
          description: String(args.description || ''),
          start_date: String(args.start_date || today),
          due_date: String(args.due_date || today),
          attachment_ids: [],
          task_mode: taskItems.length > 0 ? 'multi' : 'single',
          items: taskItems,
        });
        return { ok: true, summary: `Görev atandı · ${assignee.full_name} · ${title}` };
      }

      case 'create_directive': {
        const targetType = args.target_type === 'council' ? 'council' : 'unit';
        const targetIds = Array.isArray(args.target_ids)
          ? args.target_ids.map((x) => String(x || '').trim()).filter(Boolean)
          : [];
        if (targetIds.length === 0) {
          return { ok: false, summary: 'Talimat için en az bir hedef kurul veya birim seçilmeli.' };
        }
        const count = await sendDirectives(user, councils, units, {
          target_type: targetType,
          target_ids: targetIds,
          title: String(args.title || '').trim(),
          body_text: String(args.body_text || '').trim(),
          attachment_ids: [],
        });
        return { ok: true, summary: `Talimat gönderildi · ${count} hedef · ${String(args.title || '')}` };
      }

      case 'create_correspondence': {
        const recipientId = String(args.recipient_council_id || '').trim();
        if (!recipientId) {
          return { ok: false, summary: 'Yazışma için alıcı kurul ID gereklidir.' };
        }
        await sendCorrespondence(user, councils, {
          recipient_council_id: recipientId,
          title: String(args.title || '').trim(),
          body_text: String(args.body_text || '').trim(),
          attachment_ids: [],
        });
        return { ok: true, summary: `Yazışma gönderildi · ${String(args.title || '')}` };
      }

      case 'create_personal_note': {
        const existingNotes = await listMyPersonalNotes(user);
        const nextPage =
          existingNotes.reduce((max, n) => Math.max(max, Number(n.page_number || 0)), 0) + 1;
        const note = await createPersonalNote(user, {
          page_number: nextPage,
          title: String(args.title || `Sayfa ${nextPage}`),
          body_text: String(args.body_text || ''),
        });
        return { ok: true, summary: `Notlarım sayfası oluşturuldu · Sayfa ${note.page_number} · ${note.title}` };
      }

      case 'create_province_event': {
        const codes = Array.isArray(args.province_codes)
          ? args.province_codes.map((c) => String(c || '').padStart(2, '0'))
          : [];
        const statusRaw = String(args.status || 'Planlandı');
        const status: ProvinceEventStatus =
          statusRaw === 'Yayınlandı' || statusRaw === 'Tamamlandı' || statusRaw === 'İptal'
            ? statusRaw
            : 'Planlandı';
        const ev = await createProvinceEvent(user, {
          title: String(args.title || '').trim(),
          topic: String(args.topic || ''),
          description: String(args.description || ''),
          event_date: String(args.event_date || today),
          event_time: String(args.event_time || ''),
          location_detail: String(args.location_detail || ''),
          province_codes: codes,
          origin_province_code: user.province_code || codes[0] || '',
          fee_amount: Number(args.fee_amount || 0),
          fee_notes: String(args.fee_notes || ''),
          status,
          attachment_ids: [],
        });
        return { ok: true, summary: `İl etkinliği oluşturuldu · ${ev.title} (${ev.event_date})` };
      }

      case 'create_audit_report': {
        const unit = resolveUnit(
          user,
          units,
          args.unit_id,
          (u) => u.slug === 'denetim-birimi' || u.slug === 'icra-birimi'
        );
        if (!unit) return { ok: false, summary: 'Denetim birimi bulunamadı.' };
        await createAuditReport(user, unit, {
          title: String(args.title || '').trim(),
          report_date: String(args.report_date || today),
          description: String(args.description || ''),
          body_text: String(args.body_text || '').trim(),
          attachment_ids: [],
        });
        return { ok: true, summary: `Denetim raporu eklendi · ${unit.name} · ${String(args.title || '')}` };
      }

      case 'create_intelligence_report': {
        const unit = resolveUnit(
          user,
          units,
          args.unit_id,
          (u) => u.council_id === 'koruma-ve-istihbarat'
        );
        if (!unit) return { ok: false, summary: 'İstihbarat birimi bulunamadı.' };
        await createIntelligenceReport(user, unit, {
          title: String(args.title || '').trim(),
          report_date: String(args.report_date || today),
          body_text: String(args.body_text || '').trim(),
          sent_to_crisis_unit: Boolean(args.sent_to_crisis_unit),
          sent_to_council_chair: Boolean(args.sent_to_council_chair),
          attachment_ids: [],
        });
        return { ok: true, summary: `İstihbarat raporu eklendi · ${unit.name} · ${String(args.title || '')}` };
      }

      default:
        return { ok: false, summary: `Desteklenmeyen işlem: ${actionName}` };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'İşlem yetkisi reddedildi veya hata oluştu.';
    return { ok: false, summary: msg };
  }
}
