import { signInWithPopup, signOut, type User as FirebaseUser } from 'firebase/auth';
import {
  arrayUnion,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  runTransaction,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
  type Unsubscribe,
} from 'firebase/firestore';
import type {
  ArchiveDocument,
  AuditMinute,
  AuditReport,
  AuditReportReply,
  CorrespondenceRecord,
  Council,
  DevelopmentRecord,
  DirectiveRecord,
  DirectoryUser,
  EmergencyBroadcast,
  ExamActivityLog,
  ExamName,
  ExamResult,
  FileAttachment,
  FinancialEntry,
  FinancialRevision,
  HighCouncilLog,
  IntelligenceReport,
  InventoryHistoryEntry,
  InventoryItem,
  MarketingGoal,
  MarketingGoalDispatch,
  MarketingGoalItem,
  MarketingStrategy,
  PersonalNote,
  PortalNotification,
  PortalUser,
  ProvinceEvent,
  ProvinceEventStatus,
  ProvinceMember,
  ProvinceMemberRole,
  ProvinceOrganization,
  ProvinceOrgDesignation,
  ProvinceOrgStatus,
  RoleDefinition,
  RoleScope,
  RosterCategory,
  RosterMember,
  SaleRecord,
  SecurityEventRecord,
  ShippingStatus,
  TaskItem,
  TaskPoolItem,
  TaskPoolPriority,
  TaskPoolStatus,
  TaskRecord,
  TaskResponseRecord,
  Unit,
  UserInvite,
} from '../types/portal';
import { auth, db, googleProvider, handleFirestoreError, OperationType } from './firebase';
import { formatPeriodMonthTR, getProvinceName, PROVINCE_BY_CODE } from './turkeyProvinces';

export const BOOTSTRAPPED_OWNER_EMAIL = 'z.pantheas@gmail.com';
const CHUNK_CHAR_SIZE = 350_000;
const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// =========================================================================
// UTILITIES
// =========================================================================

export function formatCurrency(val: number): string {
  return new Intl.NumberFormat('tr-TR', {
    style: 'currency',
    currency: 'TRY',
    minimumFractionDigits: 2,
  }).format(Number(val || 0));
}

export function formatDateTime(str: string | null | undefined): string {
  if (!str) return '-';
  return str.replace('T', ' ').slice(0, 16);
}

export function tsToIso(val: unknown): string {
  if (!val) return '';
  if (typeof val === 'string') return val;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof (val as { toDate?: () => Date }).toDate === 'function') {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  return String(val);
}

export function emailToInviteKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9_\-]/g, '_');
}

export function slugifyTr(input: string): string {
  return input
    .trim()
    .toLowerCase()
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ş/g, 's')
    .replace(/ı/g, 'i')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/(^-|-$)/g, '');
}

export function generateDocId(prefix = ''): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/[^a-zA-Z0-9]/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return prefix ? `${prefix}_${rand}` : rand;
}

export const UNIT_AUDIT_VIEW_PERMISSION = 'unit_audit_view';

export function getScopeRank(scope: RoleScope | string | undefined): number {
  if (scope === 'top_executive') return 5;
  if (scope === 'high_council') return 4;
  if (scope === 'council_chair') return 3;
  if (scope === 'unit_head') return 2;
  return 1;
}

export function isFullViewerUser(user: PortalUser): boolean {
  return user.scope === 'top_executive' || user.scope === 'high_council';
}

export function isQueenUser(user: PortalUser): boolean {
  if (!user) return false;
  if ((user.email || '').trim().toLowerCase() === 'z.pantheas@gmail.com') return true;
  if (user.scope !== 'top_executive') return false;
  return (
    user.role_key === 'queen' ||
    user.role_title === 'Cadıların Kraliçesi' ||
    user.custom_title === 'Cadıların Kraliçesi'
  );
}

export function isRestrictedUnitMember(user: PortalUser): boolean {
  return user.scope === 'unit_member' || user.scope === 'custom';
}

export function hasUnitAuditPermission(user: PortalUser): boolean {
  return (
    getScopeRank(user.scope) >= 2 ||
    (Array.isArray(user.permissions) && user.permissions.includes(UNIT_AUDIT_VIEW_PERMISSION))
  );
}

export function canUserManageTaskPool(user: PortalUser): boolean {
  return getScopeRank(user.scope) >= 2;
}

export function getAssignableSubordinates(
  actor: PortalUser,
  directory: DirectoryUser[]
): DirectoryUser[] {
  const actorRank = getScopeRank(actor.scope);
  if (actorRank < 2) return [];
  return directory
    .filter((target) => {
      if (Number(target.is_active) !== 1 || Number(target.is_archived) !== 0) return false;
      if (getScopeRank(target.scope) >= actorRank) return false;
      if (actor.scope === 'council_chair') {
        return Boolean(actor.council_id) && target.council_id === actor.council_id;
      }
      if (actor.scope === 'unit_head') {
        return Boolean(actor.unit_id) && target.unit_id === actor.unit_id;
      }
      return true;
    })
    .sort((a, b) => a.full_name.localeCompare(b.full_name, 'tr'));
}

export function isHighAdminUser(user: PortalUser): boolean {
  return (
    user.scope === 'top_executive' ||
    (getScopeRank(user.scope) >= 2 &&
      (user.council_id === 'yuksek-idare' ||
        user.unit_slug === 'denetim-birimi' ||
        user.unit_slug === 'icra-birimi'))
  );
}

export async function getFreshIdToken(): Promise<string> {
  const fbUser = auth.currentUser;
  if (!fbUser) {
    throw new Error('Aktif Google oturumu bulunamadı.');
  }
  return fbUser.getIdToken();
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const sub = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode.apply(null, Array.from(sub));
  }
  return btoa(binary);
}

function base64ToUint8Array(b64: string): Uint8Array {
  const binary = atob(b64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function compressImageToFile(file: File, maxDim = 512): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  return new Promise((resolve) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      try {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(url);
          resolve(file);
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        canvas.toBlob(
          (blob) => {
            URL.revokeObjectURL(url);
            if (!blob) {
              resolve(file);
              return;
            }
            const cleanBase = file.name.replace(/\.[^.]+$/, '');
            resolve(new File([blob], `${cleanBase}.jpg`, { type: 'image/jpeg' }));
          },
          'image/jpeg',
          0.84
        );
      } catch {
        URL.revokeObjectURL(url);
        resolve(file);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve(file);
    };
    img.src = url;
  });
}

// =========================================================================
// SEED DATA (100% COMPATIBLE WITH FIRESTORE SECURITY RULES)
// =========================================================================

const SEED_COUNCILS = [
  {
    id: 'danismanlik-ve-rehberlik',
    slug: 'danismanlik-ve-rehberlik',
    name: 'Danışmanlık ve Rehberlik Kurulu',
    chair_role_title: 'Danışmanlık ve Rehberlik Kurulu Başkanı',
    description: 'Topluluk içi danışmanlık, rehberlik, astroloji ve ezoterik hizmet birimleri.',
  },
  {
    id: 'yuksek-idare',
    slug: 'yuksek-idare',
    name: 'Yüksek İdare Kurulu',
    chair_role_title: 'Yüksek İdare Kurulu Başkanı',
    description: 'Topluluk içi denetim, icra, tutanak ve idari uygunluk süreçleri.',
  },
  {
    id: 'bilgi-ve-egitim',
    slug: 'bilgi-ve-egitim',
    name: 'Bilgi ve Eğitim Kurulu',
    chair_role_title: 'Bilgi ve Eğitim Kurulu Başkanı',
    description: 'Akademi eğitimleri, kütüphane yayınları ve deste/yayın çalışmaları.',
  },
  {
    id: 'ticari-faaliyetler-ve-uretim',
    slug: 'ticari-faaliyetler-ve-uretim',
    name: 'Ticari Faaliyetler ve Üretim Kurulu',
    chair_role_title: 'Ticari Faaliyetler ve Üretim Kurulu Başkanı',
    description: 'Mağaza stoğu, satış operasyonları, reklam stratejileri ve bütçe yönetimi.',
  },
  {
    id: 'koruma-ve-istihbarat',
    slug: 'koruma-ve-istihbarat',
    name: 'Koruma ve İstihbarat Kurulu',
    chair_role_title: 'Koruma ve İstihbarat Kurulu Başkanı',
    description: 'İç istihbarat, dış istihbarat, kriz yönetimi ve acil durum bildirileri.',
  },
];

const SEED_UNITS = [
  {
    id: 'the-witches-guides',
    council_id: 'danismanlik-ve-rehberlik',
    council_name: 'Danışmanlık ve Rehberlik Kurulu',
    slug: 'the-witches-guides',
    name: 'The Witches Guides',
    head_role_title: 'The Witches Guides Birim Başkanı',
    panel_type: 'advisory',
    description: 'Rehberlik danışmanlık hizmetleri, randevu ve gelişme yönetimi.',
  },
  {
    id: 'the-witches-magic',
    council_id: 'danismanlik-ve-rehberlik',
    council_name: 'Danışmanlık ve Rehberlik Kurulu',
    slug: 'the-witches-magic',
    name: 'The Witches Magic',
    head_role_title: 'The Witches Magic Birim Başkanı',
    panel_type: 'advisory',
    description: 'Majikal çalışma danışmanlığı, hizmet satış ve randevu takibi.',
  },
  {
    id: 'the-witches-esotericism',
    council_id: 'danismanlik-ve-rehberlik',
    council_name: 'Danışmanlık ve Rehberlik Kurulu',
    slug: 'the-witches-esotericism',
    name: 'The Witches Esotericism',
    head_role_title: 'The Witches Esotericism Birim Başkanı',
    panel_type: 'advisory',
    description: 'Ezoterik danışmanlık ve özel çalışma kayıtları.',
  },
  {
    id: 'the-witches-astrology',
    council_id: 'danismanlik-ve-rehberlik',
    council_name: 'Danışmanlık ve Rehberlik Kurulu',
    slug: 'the-witches-astrology',
    name: 'The Witches Astrology',
    head_role_title: 'The Witches Astrology Birim Başkanı',
    panel_type: 'advisory',
    description: 'Astrolojik analiz, harita yorumu ve randevu yönetimi.',
  },
  {
    id: 'denetim-birimi',
    council_id: 'yuksek-idare',
    council_name: 'Yüksek İdare Kurulu',
    slug: 'denetim-birimi',
    name: 'Denetim Birimi',
    head_role_title: 'Denetim Birimi Başkanı',
    panel_type: 'audit',
    description: 'Kurumsal denetim raporları ve tutanak inceleme merkezi.',
  },
  {
    id: 'icra-birimi',
    council_id: 'yuksek-idare',
    council_name: 'Yüksek İdare Kurulu',
    slug: 'icra-birimi',
    name: 'İcra Birimi',
    head_role_title: 'İcra Birimi Başkanı',
    panel_type: 'executive_minutes',
    description: 'Denetim raporlarını yanıtlama ve ilişkili tutanak oluşturma merkezi.',
  },
  {
    id: 'the-witches-academy',
    council_id: 'bilgi-ve-egitim',
    council_name: 'Bilgi ve Eğitim Kurulu',
    slug: 'the-witches-academy',
    name: 'The Witches Academy',
    head_role_title: 'The Witches Academy Birim Başkanı',
    panel_type: 'academy',
    description: 'Eğitim programları, müfredat gelişmeleri ve kayıt satışları.',
  },
  {
    id: 'the-witches-library',
    council_id: 'bilgi-ve-egitim',
    council_name: 'Bilgi ve Eğitim Kurulu',
    slug: 'the-witches-library',
    name: 'The Witches Library',
    head_role_title: 'The Witches Library Birim Başkanı',
    panel_type: 'library',
    description: 'Kütüphane yayınları, arşiv gelişmeleri ve eser satışları.',
  },
  {
    id: 'the-witches-deck',
    council_id: 'bilgi-ve-egitim',
    council_name: 'Bilgi ve Eğitim Kurulu',
    slug: 'the-witches-deck',
    name: 'The Witches Deck',
    head_role_title: 'The Witches Deck Birim Başkanı',
    panel_type: 'deck',
    description: 'Özel deste üretimi, gelişmeler ve satış yönetimi.',
  },
  {
    id: 'the-witches-store',
    council_id: 'ticari-faaliyetler-ve-uretim',
    council_name: 'Ticari Faaliyetler ve Üretim Kurulu',
    slug: 'the-witches-store',
    name: 'The Witches Store',
    head_role_title: 'The Witches Store Birim Başkanı',
    panel_type: 'store',
    description: 'Ürün stoğu, fiziki/dijital satışlar ve kargo operasyon takibi.',
  },
  {
    id: 'reklam-ve-kampanya',
    council_id: 'ticari-faaliyetler-ve-uretim',
    council_name: 'Ticari Faaliyetler ve Üretim Kurulu',
    slug: 'reklam-ve-kampanya',
    name: 'Reklam ve Kampanya Yönetim Birimi',
    head_role_title: 'Reklam ve Kampanya Yönetim Birimi Başkanı',
    panel_type: 'marketing',
    description: 'Aylık hedefler, kampanya stratejileri ve kurul/birim talimat gönderimi.',
  },
  {
    id: 'butce-ve-kaynak',
    council_id: 'ticari-faaliyetler-ve-uretim',
    council_name: 'Ticari Faaliyetler ve Üretim Kurulu',
    slug: 'butce-ve-kaynak',
    name: 'Bütçe ve Kaynak Yönetim Birimi',
    head_role_title: 'Bütçe ve Kaynak Yönetim Birimi Başkanı',
    panel_type: 'budget',
    description: 'Aylık gelir/gider defteri, net bakiye ve denetimli revizyon kayıtları.',
  },
  {
    id: 'ic-istihbarat',
    council_id: 'koruma-ve-istihbarat',
    council_name: 'Koruma ve İstihbarat Kurulu',
    slug: 'ic-istihbarat',
    name: 'İç İstihbarat Birimi',
    head_role_title: 'İç İstihbarat Birimi Başkanı',
    panel_type: 'intel_internal',
    description: 'İç istihbarat raporlaması, kriz birimine aktarım ve talimat gönderimi.',
  },
  {
    id: 'dis-istihbarat',
    council_id: 'koruma-ve-istihbarat',
    council_name: 'Koruma ve İstihbarat Kurulu',
    slug: 'dis-istihbarat',
    name: 'Dış İstihbarat Birimi',
    head_role_title: 'Dış İstihbarat Birimi Başkanı',
    panel_type: 'intel_external',
    description: 'Dış istihbarat raporlaması, kriz birimine aktarım ve talimat gönderimi.',
  },
  {
    id: 'guvenlik-ve-kriz',
    council_id: 'koruma-ve-istihbarat',
    council_name: 'Koruma ve İstihbarat Kurulu',
    slug: 'guvenlik-ve-kriz',
    name: 'Güvenlik ve Kriz Yönetim Birimi',
    head_role_title: 'Güvenlik ve Kriz Yönetim Birimi Başkanı',
    panel_type: 'crisis',
    description: 'Gelen istihbarat raporları, gizli kriz raporları ve acil durum bildirisi yayını.',
  },
];

async function ensureSeedStructure(user: PortalUser): Promise<void> {
  if (user.scope !== 'top_executive') return;
  try {
    const seedRef = doc(db, 'portal_meta', 'seed_v1');
    const seedSnap = await getDoc(seedRef);
    if (seedSnap.exists()) return;

    const batch = writeBatch(db);
    for (const c of SEED_COUNCILS) {
      batch.set(doc(db, 'councils', c.id), {
        id: c.id,
        slug: c.slug,
        name: c.name,
        chair_role_title: c.chair_role_title,
        description: c.description,
        is_active: 1,
        created_at: serverTimestamp(),
      });
    }

    for (const u of SEED_UNITS) {
      batch.set(doc(db, 'units', u.id), {
        id: u.id,
        council_id: u.council_id,
        council_name: u.council_name,
        slug: u.slug,
        name: u.name,
        head_role_title: u.head_role_title,
        panel_type: u.panel_type,
        description: u.description,
        is_active: 1,
        created_at: serverTimestamp(),
      });
    }

    const baseRoles: RoleDefinition[] = [
      {
        id: 'queen',
        role_key: 'queen',
        title: 'Cadıların Kraliçesi',
        scope: 'top_executive',
        council_id: '',
        unit_id: '',
        permissions: ['*'],
        is_system: 1,
      },
      {
        id: 'prince',
        role_key: 'prince',
        title: 'Prens',
        scope: 'top_executive',
        council_id: '',
        unit_id: '',
        permissions: ['*'],
        is_system: 1,
      },
      {
        id: 'princess',
        role_key: 'princess',
        title: 'Prenses',
        scope: 'top_executive',
        council_id: '',
        unit_id: '',
        permissions: ['*'],
        is_system: 1,
      },
      {
        id: 'high_council',
        role_key: 'high_council',
        title: 'Yüksek Konsey',
        scope: 'high_council',
        council_id: '',
        unit_id: '',
        permissions: ['view_all', 'high_council_archive', 'export_reports'],
        is_system: 1,
      },
      ...SEED_COUNCILS.map((c) => ({
        id: `chair_${c.id}`,
        role_key: `chair:${c.slug}`,
        title: c.chair_role_title,
        scope: 'council_chair' as RoleScope,
        council_id: c.id,
        unit_id: '',
        permissions: ['council_manage', 'correspondence', 'directives', 'tasks'],
        is_system: 1,
      })),
      ...SEED_UNITS.map((u) => ({
        id: `unit_${u.id}`,
        role_key: `unit:${u.slug}`,
        title: u.head_role_title,
        scope: 'unit_head' as RoleScope,
        council_id: u.council_id,
        unit_id: u.id,
        permissions: ['unit_manage', 'correspondence_to_chair'],
        is_system: 1,
      })),
      {
        id: 'unit_member',
        role_key: 'unit_member',
        title: 'Birim Üyesi',
        scope: 'unit_member',
        council_id: '',
        unit_id: '',
        permissions: [],
        is_system: 1,
      },
    ];

    for (const r of baseRoles) {
      batch.set(doc(db, 'role_definitions', r.id), r);
    }

    batch.set(seedRef, {
      seeded: true,
      owner_uid: user.uid,
      created_at: serverTimestamp(),
    });

    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'portal_meta/seed_v1');
  }
}

// =========================================================================
// LOGGING & NOTIFICATIONS
// =========================================================================

export async function recordHighCouncilLog(params: {
  actor: PortalUser;
  actionType: string;
  description: string;
  councilName?: string;
  unitName?: string;
  relatedEntityType?: string;
  relatedEntityId?: string;
  attachmentIds?: string[];
}): Promise<void> {
  try {
    const id = generateDocId('log');
    const now = new Date().toISOString();
    await setDoc(doc(db, 'high_council_logs', id), {
      id,
      actor_uid: params.actor.uid,
      actor_name: params.actor.full_name,
      actor_username: params.actor.username,
      actor_title: params.actor.custom_title || params.actor.role_title,
      council_name: params.councilName ?? (params.actor.council_name || 'Üst Yönetim'),
      unit_name: params.unitName ?? (params.actor.unit_name || 'Merkez'),
      action_type: params.actionType,
      event_date: now.slice(0, 10),
      event_time: now.slice(11, 19),
      description: params.description.slice(0, 2900),
      related_entity_type: params.relatedEntityType || '',
      related_entity_id: params.relatedEntityId || '',
      attachment_ids: params.attachmentIds || [],
      created_at: serverTimestamp(),
    });
  } catch (err) {
    console.warn('High council log skipped:', err);
  }
}

export async function recordSecurityEvent(params: {
  userUid: string;
  username: string;
  eventType: string;
  detail: string;
}): Promise<void> {
  try {
    const id = generateDocId('sec');
    await setDoc(doc(db, 'security_events', id), {
      id,
      user_uid: params.userUid,
      username: params.username,
      event_type: params.eventType,
      detail: params.detail.slice(0, 1900),
      created_at: serverTimestamp(),
    });
  } catch (err) {
    console.warn('Security event log skipped:', err);
  }
}

async function sendNotifications(
  recipientUids: string[],
  category: PortalNotification['category'],
  title: string,
  body: string,
  linkSection: string
): Promise<void> {
  const unique = [...new Set(recipientUids)].filter((u) => Boolean(u));
  if (unique.length === 0) return;
  try {
    const batch = writeBatch(db);
    for (const uid of unique.slice(0, 100)) {
      const id = generateDocId('ntf');
      batch.set(doc(db, 'notifications', id), {
        id,
        user_uid: uid,
        category,
        title: title.slice(0, 190),
        body: body.slice(0, 1900),
        link_section: linkSection,
        is_read: 0,
        created_at: serverTimestamp(),
      });
    }
    await batch.commit();
  } catch (err) {
    console.warn('Notification dispatch warning:', err);
  }
}

async function getActiveDirectory(): Promise<DirectoryUser[]> {
  try {
    const snap = await getDocs(query(collection(db, 'directory'), where('is_active', '==', 1)));
    return snap.docs
      .map((d) => d.data() as DirectoryUser)
      .filter((u) => Number(u.is_archived) === 0);
  } catch {
    return [];
  }
}

// =========================================================================
// FILE STORAGE (CHUNKED FIRESTORE /files + /file_chunks)
// =========================================================================

const fileMetaCache = new Map<string, FileAttachment>();

function mapFileAttachment(raw: Record<string, unknown>): FileAttachment {
  const item: FileAttachment = {
    id: String(raw.id || ''),
    original_name: String(raw.original_name || 'dosya'),
    mime_type: String(raw.mime_type || 'application/octet-stream'),
    size_bytes: Number(raw.size_bytes || 0),
    chunk_count: Number(raw.chunk_count || 1),
    category: String(raw.category || 'belge'),
    council_id: String(raw.council_id || ''),
    council_name: raw.council_name ? String(raw.council_name) : undefined,
    unit_id: String(raw.unit_id || ''),
    unit_name: raw.unit_name ? String(raw.unit_name) : undefined,
    visibility: String(raw.visibility || 'unit'),
    uploader_uid: String(raw.uploader_uid || ''),
    is_archived: Number(raw.is_archived || 0),
    created_at: tsToIso(raw.created_at),
  };
  if (item.id) fileMetaCache.set(item.id, item);
  return item;
}

export async function hydrateAttachments(attachmentIds: unknown): Promise<FileAttachment[]> {
  if (!Array.isArray(attachmentIds) || attachmentIds.length === 0) return [];
  const ids = attachmentIds.map(String).filter((id) => Boolean(id));
  const results: FileAttachment[] = [];
  await Promise.all(
    ids.map(async (fid) => {
      const cached = fileMetaCache.get(fid);
      if (cached) {
        results.push(cached);
        return;
      }
      try {
        const snap = await getDoc(doc(db, 'files', fid));
        if (snap.exists()) {
          results.push(mapFileAttachment(snap.data() as Record<string, unknown>));
        }
      } catch {
        // Skip unreadable attachment gracefully
      }
    })
  );
  return results.sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
}

export async function uploadFilesToFirestore(
  fileList: FileList | File[],
  meta: {
    category?: string;
    visibility?: 'all' | 'council' | 'unit' | 'executive' | 'roster' | 'exam' | 'private_note' | 'private_assistant' | 'high_council_room';
    council_id?: string | null;
    unit_id?: string | null;
    note_id?: string | null;
  },
  actor: PortalUser
): Promise<FileAttachment[]> {
  const arr = Array.from(fileList);
  if (arr.length === 0) return [];

  const uploaded: FileAttachment[] = [];
  const visibility = meta.visibility || 'unit';
  const councilId = meta.council_id ?? actor.council_id ?? '';
  const unitId = meta.unit_id ?? actor.unit_id ?? '';
  const noteId = (meta.note_id || '').trim().slice(0, 128);

  for (const file of arr) {
    if (file.size > MAX_UPLOAD_BYTES) {
      throw new Error(`"${file.name}" 20 MB sınırını aşıyor.`);
    }
    const buffer = await file.arrayBuffer();
    const b64 = arrayBufferToBase64(buffer) || 'AA==';
    const chunks: string[] = [];
    for (let i = 0; i < b64.length; i += CHUNK_CHAR_SIZE) {
      chunks.push(b64.slice(i, i + CHUNK_CHAR_SIZE));
    }
    if (chunks.length === 0) chunks.push('AA==');

    const fileId = generateDocId('file');
    try {
      const metaPayload: Record<string, unknown> = {
        id: fileId,
        original_name: file.name.slice(0, 250) || 'dosya',
        mime_type: (file.type || 'application/octet-stream').slice(0, 115),
        size_bytes: file.size,
        chunk_count: chunks.length,
        category: (meta.category || 'belge').slice(0, 75),
        council_id: councilId,
        unit_id: unitId,
        visibility,
        uploader_uid: actor.uid,
        is_archived: 0,
        created_at: serverTimestamp(),
      };
      if (noteId) metaPayload.note_id = noteId;

      // Commit in batches of up to 200 writes so large files stay under Firestore 500-op limit
      let batch = writeBatch(db);
      let ops = 0;
      batch.set(doc(db, 'files', fileId), metaPayload);
      ops++;

      for (let idx = 0; idx < chunks.length; idx++) {
        const chunkId = `${fileId}_c${idx}`;
        const chunkPayload: Record<string, unknown> = {
          id: chunkId,
          file_id: fileId,
          chunk_index: idx,
          data_b64: chunks[idx],
          uploader_uid: actor.uid,
          council_id: councilId,
          unit_id: unitId,
          visibility,
          created_at: serverTimestamp(),
        };
        if (noteId) chunkPayload.note_id = noteId;
        batch.set(doc(db, 'file_chunks', chunkId), chunkPayload);
        ops++;
        if (ops >= 200) {
          await batch.commit();
          batch = writeBatch(db);
          ops = 0;
        }
      }
      if (ops > 0) {
        await batch.commit();
      }

      const item = mapFileAttachment({
        ...metaPayload,
        created_at: new Date().toISOString(),
      });
      uploaded.push(item);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `files/${fileId}`);
    }
  }

  if (visibility !== 'private_note' && visibility !== 'private_assistant' && visibility !== 'high_council_room') {
    await recordHighCouncilLog({
      actor,
      actionType: 'Dosya Yükleme',
      description: `${uploaded.length} dosya yüklendi: ${uploaded.map((f) => f.original_name).join(', ')}`,
      attachmentIds: uploaded.map((f) => f.id),
    });
  }

  return uploaded;
}

export async function fetchFileBase64(fileId: string): Promise<{ meta: FileAttachment; base64: string }> {
  try {
    const fileSnap = await getDoc(doc(db, 'files', fileId));
    if (!fileSnap.exists()) {
      throw new Error('Dosya kaydı bulunamadı.');
    }
    const meta = mapFileAttachment(fileSnap.data() as Record<string, unknown>);
    const count = Math.max(1, meta.chunk_count || 1);
    const parts: string[] = [];
    const BATCH_SIZE = 10;
    for (let start = 0; start < count; start += BATCH_SIZE) {
      const batchLen = Math.min(BATCH_SIZE, count - start);
      const chunkSnaps = await Promise.all(
        Array.from({ length: batchLen }, (_, offset) =>
          getDoc(doc(db, 'file_chunks', `${fileId}_c${start + offset}`))
        )
      );
      for (const cs of chunkSnaps) {
        if (!cs.exists()) throw new Error('Dosya parçası eksik.');
        parts.push(String(cs.data().data_b64 || ''));
      }
    }
    return { meta, base64: parts.join('') };
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `files/${fileId}`);
  }
}

export async function fetchFileBlob(fileId: string): Promise<{ meta: FileAttachment; blob: Blob }> {
  const { meta, base64 } = await fetchFileBase64(fileId);
  const bytes = base64ToUint8Array(base64);
  const blob = new Blob([bytes.buffer as ArrayBuffer], { type: meta.mime_type || 'application/octet-stream' });
  return { meta, blob };
}

export async function fetchFileObjectUrl(fileId: string): Promise<string> {
  const { blob } = await fetchFileBlob(fileId);
  return URL.createObjectURL(blob);
}

export async function downloadFirestoreFile(file: FileAttachment): Promise<void> {
  const { blob } = await fetchFileBlob(file.id);
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = file.original_name;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 10000);
}

// =========================================================================
// AUTHENTICATION, BOOTSTRAP & INVITE ONBOARDING
// =========================================================================

export type SessionResolution =
  | { status: 'authenticated'; user: PortalUser }
  | { status: 'needs_bootstrap'; fbUser: FirebaseUser }
  | { status: 'uninvited'; email: string }
  | { status: 'disabled'; reason: string };

function mapPortalUser(raw: Record<string, unknown>): PortalUser {
  return {
    id: String(raw.uid || ''),
    uid: String(raw.uid || ''),
    email: String(raw.email || ''),
    username: String(raw.username || ''),
    full_name: String(raw.full_name || ''),
    role_key: String(raw.role_key || ''),
    role_title: String(raw.role_title || ''),
    scope: (raw.scope as RoleScope) || 'custom',
    council_id: String(raw.council_id || ''),
    council_name: raw.council_name ? String(raw.council_name) : '',
    unit_id: String(raw.unit_id || ''),
    unit_name: raw.unit_name ? String(raw.unit_name) : '',
    unit_slug: raw.unit_slug ? String(raw.unit_slug) : '',
    custom_title: String(raw.custom_title || raw.role_title || ''),
    permissions: Array.isArray(raw.permissions) ? raw.permissions.map(String) : [],
    is_active: Number(raw.is_active ?? 1),
    is_archived: Number(raw.is_archived ?? 0),
    last_login_at: String(raw.last_login_at || ''),
    created_at: tsToIso(raw.created_at),
  };
}

export async function signInWithGooglePopup(): Promise<FirebaseUser> {
  const cred = await signInWithPopup(auth, googleProvider);
  return cred.user;
}

let lastLoggedSessionUid: string | null = null;

export async function resolveSignedInSession(fbUser: FirebaseUser): Promise<SessionResolution> {
  const email = (fbUser.email || '').trim().toLowerCase();
  if (!email) {
    await signOut(auth);
    return { status: 'disabled', reason: 'Google hesabınızda doğrulanmış e-posta bulunamadı.' };
  }

  // 1. Existing user doc?
  try {
    const userRef = doc(db, 'users', fbUser.uid);
    const userSnap = await getDoc(userRef);
    if (userSnap.exists()) {
      const portalUser = mapPortalUser(userSnap.data() as Record<string, unknown>);
      if (!portalUser.is_active || portalUser.is_archived) {
        await recordSecurityEvent({
          userUid: fbUser.uid,
          username: portalUser.username,
          eventType: 'PASIF_HESAP_GIRIS_DENEMESI',
          detail: `Pasif veya arşivlenmiş Google hesabıyla giriş denemesi: ${email}`,
        });
        await signOut(auth);
        return {
          status: 'disabled',
          reason: 'Hesabınız pasif veya arşivlenmiş durumda. Üst Yönetim ile iletişime geçin.',
        };
      }

      const nowIso = new Date().toISOString();
      await updateDoc(userRef, { last_login_at: nowIso });
      portalUser.last_login_at = nowIso;

      if (portalUser.scope === 'top_executive') {
        await ensureSeedStructure(portalUser);
      }

      if (lastLoggedSessionUid !== portalUser.uid) {
        lastLoggedSessionUid = portalUser.uid;
        await recordHighCouncilLog({
          actor: portalUser,
          actionType: 'Oturum Açma',
          description: `${portalUser.full_name} (@${portalUser.username}) Google hesabı (${email}) ile giriş yaptı.`,
        });
      }

      return { status: 'authenticated', user: portalUser };
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `users/${fbUser.uid}`);
  }

  // 2. Check portal_meta/bootstrap
  let bootstrapExists = false;
  try {
    const bootSnap = await getDoc(doc(db, 'portal_meta', 'bootstrap'));
    bootstrapExists = bootSnap.exists();
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'portal_meta/bootstrap');
  }

  if (!bootstrapExists) {
    return { status: 'needs_bootstrap', fbUser };
  }

  // 3. Bootstrapped owner email auto-recovery
  if (email === BOOTSTRAPPED_OWNER_EMAIL) {
    const username = slugifyTr(fbUser.displayName || 'kralice').replace(/-/g, '_') || 'kralice';
    const fullName = fbUser.displayName || 'Cadıların Kraliçesi';
    const userPayload = {
      uid: fbUser.uid,
      email,
      username: username.slice(0, 40),
      full_name: fullName.slice(0, 100),
      role_key: 'queen',
      role_title: 'Cadıların Kraliçesi',
      scope: 'top_executive' as RoleScope,
      council_id: '',
      council_name: '',
      unit_id: '',
      unit_name: '',
      unit_slug: '',
      custom_title: 'Cadıların Kraliçesi',
      permissions: ['*'],
      is_active: 1,
      is_archived: 0,
      last_login_at: new Date().toISOString(),
      created_at: serverTimestamp(),
    };

    try {
      const batch = writeBatch(db);
      batch.set(doc(db, 'users', fbUser.uid), userPayload);
      batch.set(doc(db, 'directory', fbUser.uid), {
        uid: fbUser.uid,
        username: userPayload.username,
        full_name: userPayload.full_name,
        role_title: userPayload.role_title,
        scope: userPayload.scope,
        council_id: '',
        unit_id: '',
        custom_title: userPayload.custom_title,
        is_active: 1,
        is_archived: 0,
      });
      await batch.commit();

      const portalUser = mapPortalUser({ ...userPayload, created_at: new Date().toISOString() });
      await ensureSeedStructure(portalUser);
      lastLoggedSessionUid = portalUser.uid;
      await recordHighCouncilLog({
        actor: portalUser,
        actionType: 'Ana Yönetici Doğrulandı',
        description: `${portalUser.full_name} (${email}) ana sahip hesabı ile bağlandı.`,
      });
      return { status: 'authenticated', user: portalUser };
    } catch (err) {
      handleFirestoreError(err, OperationType.WRITE, `users/${fbUser.uid}`);
    }
  }

  // 4. Check invite by emailKey
  const invKey = emailToInviteKey(email);
  try {
    const invRef = doc(db, 'invites', invKey);
    const invSnap = await getDoc(invRef);
    if (invSnap.exists()) {
      const inv = invSnap.data() as Record<string, unknown>;
      if (Number(inv.is_active) !== 1) {
        await signOut(auth);
        return { status: 'disabled', reason: 'Bu e-posta adresine ait yetkili daveti pasifleştirilmiş.' };
      }

      const nowIso = new Date().toISOString();
      const userPayload = {
        uid: fbUser.uid,
        email,
        username: String(inv.username || email.split('@')[0]).slice(0, 60),
        full_name: String(inv.full_name || fbUser.displayName || email),
        role_key: String(inv.role_key || 'custom'),
        role_title: String(inv.role_title || 'Yetkili'),
        scope: (inv.scope as RoleScope) || 'custom',
        council_id: String(inv.council_id || ''),
        council_name: String(inv.council_name || ''),
        unit_id: String(inv.unit_id || ''),
        unit_name: String(inv.unit_name || ''),
        unit_slug: String(inv.unit_slug || ''),
        custom_title: String(inv.custom_title || inv.role_title || 'Yetkili'),
        permissions: Array.isArray(inv.permissions) ? inv.permissions.map(String) : [],
        is_active: 1,
        is_archived: 0,
        last_login_at: nowIso,
        created_at: serverTimestamp(),
      };

      const batch = writeBatch(db);
      batch.set(doc(db, 'users', fbUser.uid), userPayload);
      batch.set(doc(db, 'directory', fbUser.uid), {
        uid: fbUser.uid,
        username: userPayload.username,
        full_name: userPayload.full_name,
        role_title: userPayload.role_title,
        scope: userPayload.scope,
        council_id: userPayload.council_id,
        unit_id: userPayload.unit_id,
        custom_title: userPayload.custom_title,
        is_active: 1,
        is_archived: 0,
      });
      batch.update(invRef, { consumed_uid: fbUser.uid });
      await batch.commit();

      const portalUser = mapPortalUser({ ...userPayload, created_at: nowIso });
      if (portalUser.scope === 'top_executive') {
        await ensureSeedStructure(portalUser);
      }

      lastLoggedSessionUid = portalUser.uid;
      await recordHighCouncilLog({
        actor: portalUser,
        actionType: 'İlk Giriş / Davet Kabulü',
        description: `${portalUser.full_name} (@${portalUser.username}, ${email}) davetli Google hesabıyla ilk girişini yaptı.`,
      });
      return { status: 'authenticated', user: portalUser };
    }
  } catch (err) {
    // Permission denied means no invite exists for this user or email mismatch
    const msg = err instanceof Error ? err.message : '';
    if (!msg.toLowerCase().includes('permission') && !msg.toLowerCase().includes('yetki')) {
      handleFirestoreError(err, OperationType.GET, `invites/${invKey}`);
    }
  }

  // 5. Uninvited Google sign-in attempt
  await recordSecurityEvent({
    userUid: fbUser.uid,
    username: email,
    eventType: 'YETKISIZ_GOOGLE_GIRIS_DENEMESI',
    detail: `Davetli olmayan Google hesabıyla giriş denemesi: ${email}`,
  });
  await signOut(auth);
  return { status: 'uninvited', email };
}

export async function completeFirstBootstrap(
  fbUser: FirebaseUser,
  fullName: string,
  username: string
): Promise<PortalUser> {
  const email = (fbUser.email || '').trim().toLowerCase();
  const cleanName = fullName.trim();
  const cleanUser = username.trim().toLowerCase().replace(/[^a-z0-9_\-.]/g, '_');
  if (cleanName.length < 2 || cleanUser.length < 2) {
    throw new Error('Ad Soyad en az 2, kullanıcı adı en az 2 karakter olmalıdır.');
  }

  const nowIso = new Date().toISOString();
  const userPayload = {
    uid: fbUser.uid,
    email,
    username: cleanUser,
    full_name: cleanName,
    role_key: 'queen',
    role_title: 'Cadıların Kraliçesi',
    scope: 'top_executive' as RoleScope,
    council_id: '',
    council_name: '',
    unit_id: '',
    unit_name: '',
    unit_slug: '',
    custom_title: 'Cadıların Kraliçesi',
    permissions: ['*'],
    is_active: 1,
    is_archived: 0,
    last_login_at: nowIso,
    created_at: serverTimestamp(),
  };

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'portal_meta', 'bootstrap'), {
      initialized: true,
      seeded: false,
      owner_uid: fbUser.uid,
      created_at: serverTimestamp(),
    });
    batch.set(doc(db, 'users', fbUser.uid), userPayload);
    batch.set(doc(db, 'directory', fbUser.uid), {
      uid: fbUser.uid,
      username: cleanUser,
      full_name: cleanName,
      role_title: 'Cadıların Kraliçesi',
      scope: 'top_executive',
      council_id: '',
      unit_id: '',
      custom_title: 'Cadıların Kraliçesi',
      is_active: 1,
      is_archived: 0,
    });
    await batch.commit();

    const portalUser = mapPortalUser({ ...userPayload, created_at: nowIso });
    await ensureSeedStructure(portalUser);
    lastLoggedSessionUid = portalUser.uid;
    await recordHighCouncilLog({
      actor: portalUser,
      actionType: 'Sistem İlk Kurulumu',
      description: `${portalUser.full_name} (@${portalUser.username}) Cadıların Kraliçesi olarak ana yönetici hesabını oluşturdu.`,
    });
    return portalUser;
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'portal_meta/bootstrap');
  }
}

export async function signOutPortal(currentUser: PortalUser | null): Promise<void> {
  if (currentUser) {
    await recordHighCouncilLog({
      actor: currentUser,
      actionType: 'Oturum Kapatma',
      description: `${currentUser.full_name} (@${currentUser.username}) portaldaki oturumunu kapattı.`,
    });
  }
  lastLoggedSessionUid = null;
  await signOut(auth);
}

// =========================================================================
// STRUCTURE, DASHBOARD & REALTIME LISTENERS
// =========================================================================

export async function fetchStructure(): Promise<{
  councils: Council[];
  units: Unit[];
  roles: RoleDefinition[];
  directory: DirectoryUser[];
}> {
  try {
    const [cSnap, uSnap, rSnap, dSnap] = await Promise.all([
      getDocs(collection(db, 'councils')),
      getDocs(collection(db, 'units')),
      getDocs(collection(db, 'role_definitions')),
      getDocs(collection(db, 'directory')),
    ]);

    const councils = cSnap.docs
      .map((d) => ({ ...(d.data() as Council), created_at: tsToIso(d.data().created_at) }))
      .filter((c) => Number(c.is_active) === 1);

    const councilMap = new Map(councils.map((c) => [c.id, c.name]));

    const units = uSnap.docs
      .map((d) => {
        const raw = d.data() as Unit;
        return {
          ...raw,
          council_name: raw.council_name || councilMap.get(raw.council_id) || '',
          created_at: tsToIso(d.data().created_at),
        };
      })
      .filter((u) => Number(u.is_active) === 1);

    const roles = rSnap.docs.map((d) => d.data() as RoleDefinition);
    if (!roles.some((r) => r.role_key === 'unit_member')) {
      roles.push({
        id: 'unit_member',
        role_key: 'unit_member',
        title: 'Birim Üyesi',
        scope: 'unit_member',
        council_id: '',
        unit_id: '',
        permissions: [],
        is_system: 1,
      });
    }
    const directory = dSnap.docs
      .map((d) => d.data() as DirectoryUser)
      .filter((u) => Number(u.is_active) === 1 && Number(u.is_archived) === 0);

    // Order councils consistently so seeded councils appear in natural hierarchy
    const orderIdx = new Map(SEED_COUNCILS.map((c, i) => [c.id, i]));
    councils.sort((a, b) => (orderIdx.get(a.id) ?? 999) - (orderIdx.get(b.id) ?? 999));

    const unitOrderIdx = new Map(SEED_UNITS.map((u, i) => [u.id, i]));
    units.sort((a, b) => (unitOrderIdx.get(a.id) ?? 999) - (unitOrderIdx.get(b.id) ?? 999));

    return { councils, units, roles, directory };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'councils/units/roles/directory');
  }
}

export interface DashboardPayload {
  unreadNotifications: number;
  activeEmergencies: EmergencyBroadcast[];
  myOpenTasks: number;
  unitMonthlyDevelopments: number;
  unitMonthlySalesCount: number;
  unitMonthlyRevenue: number;
  recentDevelopments: DevelopmentRecord[];
}

export async function fetchDashboard(user: PortalUser): Promise<DashboardPayload> {
  const currentMonth = new Date().toISOString().slice(0, 7);
  const canReadUnitStats = hasUnitAuditPermission(user);
  try {
    const [ntfSnap, emSnap, taskList, devList, saleList] = await Promise.all([
      getDocs(query(collection(db, 'notifications'), where('user_uid', '==', user.uid))),
      getDocs(query(collection(db, 'emergency_broadcasts'), where('status', '==', 'aktif'))),
      listTasks(user),
      canReadUnitStats
        ? listDevelopments(user, {
            unitId: user.unit_id || undefined,
            councilId: !user.unit_id ? user.council_id || undefined : undefined,
          })
        : Promise.resolve([]),
      canReadUnitStats && user.unit_id ? listSales(user, user.unit_id) : Promise.resolve([]),
    ]);

    const unreadNotifications = ntfSnap.docs.filter((d) => Number(d.data().is_read) === 0).length;
    const activeEmergencies: EmergencyBroadcast[] = await Promise.all(
      emSnap.docs.map(async (d) => {
        const raw = d.data();
        const readBy = Array.isArray(raw.read_by_uids) ? raw.read_by_uids.map(String) : [];
        return {
          id: String(raw.id || d.id),
          title: String(raw.title || ''),
          body_text: String(raw.body_text || ''),
          sender_uid: String(raw.sender_uid || ''),
          sender_name: String(raw.sender_name || ''),
          sender_title: String(raw.sender_title || ''),
          status: (raw.status as 'aktif' | 'sona_erdi') || 'aktif',
          attachment_ids: Array.isArray(raw.attachment_ids) ? raw.attachment_ids.map(String) : [],
          attachments: await hydrateAttachments(raw.attachment_ids),
          read_by_uids: readBy,
          read_count: readBy.length,
          is_read_by_me: readBy.includes(user.uid) ? 1 : 0,
          published_at: tsToIso(raw.published_at),
          closed_at: String(raw.closed_at || ''),
        };
      })
    );
    activeEmergencies.sort((a, b) => b.published_at.localeCompare(a.published_at));

    const myOpenTasks = taskList.filter(
      (t) => t.assignee_uid === user.uid && t.status !== 'Tamamlandı'
    ).length;

    const unitMonthlyDevelopments = user.unit_id
      ? devList.filter((d) => d.event_date.startsWith(currentMonth)).length
      : 0;
    const monthlySales = user.unit_id
      ? saleList.filter((s) => Number(s.is_archived || 0) === 0 && s.sale_date.startsWith(currentMonth))
      : [];

    return {
      unreadNotifications,
      activeEmergencies,
      myOpenTasks,
      unitMonthlyDevelopments,
      unitMonthlySalesCount: monthlySales.length,
      unitMonthlyRevenue: monthlySales.reduce((sum, s) => sum + Number(s.amount_received || 0), 0),
      recentDevelopments: devList.slice(0, 8),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'dashboard');
  }
}

export function subscribeEmergencies(
  user: PortalUser,
  onChange: () => void
): Unsubscribe {
  const q = query(collection(db, 'emergency_broadcasts'), where('status', '==', 'aktif'));
  return onSnapshot(
    q,
    () => onChange(),
    (err) => {
      console.warn('Emergency listener error:', err.message);
    }
  );
}

export function subscribeMyNotifications(
  user: PortalUser,
  onChange: () => void
): Unsubscribe {
  const q = query(collection(db, 'notifications'), where('user_uid', '==', user.uid));
  return onSnapshot(
    q,
    () => onChange(),
    (err) => {
      console.warn('Notification listener error:', err.message);
    }
  );
}

// =========================================================================
// DEVELOPMENTS, INVENTORY & SALES
// =========================================================================

export async function listDevelopments(
  user: PortalUser,
  filter?: { unitId?: string; councilId?: string }
): Promise<DevelopmentRecord[]> {
  try {
    let q;
    if (filter?.unitId) {
      q = query(collection(db, 'developments'), where('unit_id', '==', filter.unitId), limit(500));
    } else if (filter?.councilId) {
      q = query(collection(db, 'developments'), where('council_id', '==', filter.councilId), limit(500));
    } else if (isFullViewerUser(user)) {
      q = query(collection(db, 'developments'), limit(500));
    } else if (user.scope === 'council_chair' && user.council_id) {
      q = query(collection(db, 'developments'), where('council_id', '==', user.council_id), limit(500));
    } else if (user.unit_id) {
      q = query(collection(db, 'developments'), where('unit_id', '==', user.unit_id), limit(500));
    } else {
      return [];
    }

    const snap = await getDocs(q);
    const items = await Promise.all(
      snap.docs.map(async (d) => {
        const raw = d.data();
        return {
          ...(raw as Omit<DevelopmentRecord, 'attachments' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return items.sort((a, b) => b.event_date.localeCompare(a.event_date) || b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'developments');
  }
}

export async function createDevelopment(
  user: PortalUser,
  unit: Unit,
  data: {
    title: string;
    description: string;
    body_text: string;
    event_date: string;
    attachment_ids: string[];
  }
): Promise<void> {
  const id = generateDocId('dev');
  try {
    await setDoc(doc(db, 'developments', id), {
      id,
      council_id: unit.council_id,
      council_name: unit.council_name || '',
      unit_id: unit.id,
      unit_name: unit.name,
      title: data.title.trim(),
      description: data.description.trim(),
      body_text: data.body_text.trim(),
      event_date: data.event_date,
      author_uid: user.uid,
      author_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Gelişme Kaydedildi',
      description: `${unit.name} — ${data.title}: ${(data.description || data.body_text).slice(0, 160)}`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'development',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `developments/${id}`);
  }
}

export async function listInventory(
  user: PortalUser,
  unitId?: string
): Promise<{ items: InventoryItem[]; history: InventoryHistoryEntry[] }> {
  try {
    const qItems = unitId
      ? query(collection(db, 'inventory_items'), where('unit_id', '==', unitId), limit(500))
      : isFullViewerUser(user)
        ? query(collection(db, 'inventory_items'), limit(500))
        : user.scope === 'council_chair' && user.council_id
          ? query(collection(db, 'inventory_items'), where('council_id', '==', user.council_id), limit(500))
          : user.unit_id
            ? query(collection(db, 'inventory_items'), where('unit_id', '==', user.unit_id), limit(500))
            : null;

    const qHist = unitId
      ? query(collection(db, 'inventory_history'), where('unit_id', '==', unitId), limit(500))
      : isFullViewerUser(user)
        ? query(collection(db, 'inventory_history'), limit(500))
        : user.scope === 'council_chair' && user.council_id
          ? query(collection(db, 'inventory_history'), where('council_id', '==', user.council_id), limit(500))
          : user.unit_id
            ? query(collection(db, 'inventory_history'), where('unit_id', '==', user.unit_id), limit(500))
            : null;

    if (!qItems || !qHist) return { items: [], history: [] };

    const [iSnap, hSnap] = await Promise.all([getDocs(qItems), getDocs(qHist)]);
    const items = await Promise.all(
      iSnap.docs.map(async (d) => {
        const raw = d.data();
        return {
          ...(raw as Omit<InventoryItem, 'attachments' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    const history = hSnap.docs.map((d) => ({
      ...(d.data() as Omit<InventoryHistoryEntry, 'created_at'>),
      created_at: tsToIso(d.data().created_at),
    }));

    items.sort((a, b) => b.created_at.localeCompare(a.created_at));
    history.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return { items, history };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'inventory_items');
  }
}

export async function createInventoryItem(
  user: PortalUser,
  unit: Unit,
  data: {
    product_name: string;
    category: string;
    stock_quantity: number;
    unit_price: number;
    entry_date: string;
    description: string;
    attachment_ids: string[];
  }
): Promise<void> {
  const id = generateDocId('inv');
  const histId = generateDocId('invh');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'inventory_items', id), {
      id,
      council_id: unit.council_id,
      unit_id: unit.id,
      unit_name: unit.name,
      product_name: data.product_name.trim(),
      category: data.category.trim(),
      stock_quantity: Math.max(0, Number(data.stock_quantity || 0)),
      unit_price: Math.max(0, Number(data.unit_price || 0)),
      entry_date: data.entry_date,
      description: data.description.trim(),
      attachment_ids: data.attachment_ids,
      created_by_uid: user.uid,
      created_by_name: user.full_name,
      created_at: serverTimestamp(),
    });
    batch.set(doc(db, 'inventory_history', histId), {
      id: histId,
      council_id: unit.council_id,
      unit_id: unit.id,
      inventory_id: id,
      product_name: data.product_name.trim(),
      change_amount: Math.max(0, Number(data.stock_quantity || 0)),
      previous_qty: 0,
      new_qty: Math.max(0, Number(data.stock_quantity || 0)),
      reason: 'İlk stok girişi',
      actor_uid: user.uid,
      actor_name: user.full_name,
      created_at: serverTimestamp(),
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Ürün Stoğu Eklendi',
      description: `${data.product_name} (${data.stock_quantity} adet · ${formatCurrency(data.unit_price)}) stoğa eklendi.`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'inventory',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `inventory_items/${id}`);
  }
}

export async function adjustInventoryItem(
  user: PortalUser,
  item: InventoryItem,
  delta: number,
  reason: string
): Promise<void> {
  const newQty = Math.max(0, Number(item.stock_quantity) + delta);
  const histId = generateDocId('invh');
  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'inventory_items', item.id), {
      stock_quantity: newQty,
    });
    batch.set(doc(db, 'inventory_history', histId), {
      id: histId,
      council_id: item.council_id,
      unit_id: item.unit_id,
      inventory_id: item.id,
      product_name: item.product_name,
      change_amount: newQty - item.stock_quantity,
      previous_qty: item.stock_quantity,
      new_qty: newQty,
      reason: reason || 'Manuel stok güncellemesi',
      actor_uid: user.uid,
      actor_name: user.full_name,
      created_at: serverTimestamp(),
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Stok Güncellendi',
      description: `${item.product_name}: ${item.stock_quantity} -> ${newQty} (${reason})`,
      relatedEntityType: 'inventory',
      relatedEntityId: item.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `inventory_items/${item.id}`);
  }
}

export async function listSales(user: PortalUser, unitId?: string): Promise<SaleRecord[]> {
  try {
    let q;
    if (unitId) {
      q = query(collection(db, 'sales'), where('unit_id', '==', unitId), limit(500));
    } else if (isFullViewerUser(user)) {
      q = query(collection(db, 'sales'), limit(500));
    } else if (user.scope === 'council_chair' && user.council_id) {
      q = query(collection(db, 'sales'), where('council_id', '==', user.council_id), limit(500));
    } else if (user.unit_id) {
      q = query(collection(db, 'sales'), where('unit_id', '==', user.unit_id), limit(500));
    } else {
      return [];
    }

    const snap = await getDocs(q);
    const list = await Promise.all(
      snap.docs.map(async (d) => {
        const raw = d.data();
        return {
          ...(raw as Omit<SaleRecord, 'attachments' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return list.sort((a, b) => b.sale_date.localeCompare(a.sale_date) || b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'sales');
  }
}

export async function createSale(
  user: PortalUser,
  unit: Unit,
  data: {
    inventory_item?: InventoryItem | null;
    item_name: string;
    quantity: number;
    customer_name: string;
    customer_info: string;
    listed_price: number;
    amount_received: number;
    sale_date: string;
    appointment_date: string;
    appointment_time?: string;
    description: string;
    product_type: 'fiziki' | 'dijital' | 'hizmet';
    ship_due_date: string;
    shipping_status: ShippingStatus;
    is_shipped: boolean;
    shipped_at: string;
    tracking_number: string;
    is_completed?: boolean;
    attachment_ids: string[];
  }
): Promise<void> {
  const id = generateDocId('sale');
  const idPattern = /^[a-zA-Z0-9_-]{1,128}$/;
  const safeCouncilId = String(unit.council_id || '').trim();
  const safeUnitId = String(unit.id || '').trim();
  const safeItemName = String(data.item_name || '').trim().slice(0, 200);
  if (!safeItemName) {
    throw new Error('Ürün veya hizmet adı boş olamaz.');
  }
  if (!idPattern.test(safeCouncilId) || !idPattern.test(safeUnitId)) {
    throw new Error('Birim veya kurul kimliği geçersiz biçimde olduğu için satış kaydedilemedi.');
  }

  const rawQty = Number(data.quantity);
  const qty = Math.min(100000, Math.max(1, Math.round(Number.isFinite(rawQty) ? rawQty : 1)));
  const rawListed = Number(data.listed_price);
  const listedPrice = Math.min(100000000, Math.max(0, Number.isFinite(rawListed) ? rawListed : 0));
  const rawAmount = Number(data.amount_received);
  const amountReceived = Math.min(100000000, Math.max(0, Number.isFinite(rawAmount) ? rawAmount : 0));
  const rawSaleDate = String(data.sale_date || '').trim();
  const safeSaleDate = (rawSaleDate.length >= 4 ? rawSaleDate : new Date().toISOString().slice(0, 10)).slice(0, 30);
  const safeProductType: 'fiziki' | 'dijital' | 'hizmet' =
    data.product_type === 'fiziki' || data.product_type === 'dijital' || data.product_type === 'hizmet'
      ? data.product_type
      : 'hizmet';
  const safeAttachmentIds = (Array.isArray(data.attachment_ids) ? data.attachment_ids : [])
    .map((x) => String(x || '').trim())
    .filter((x) => x.length >= 1 && x.length <= 128)
    .slice(0, 20);
  const actorUid = auth.currentUser?.uid || user.uid;
  const actorName = (user.full_name || user.username || 'Yetkili').trim().slice(0, 120) || 'Yetkili';
  const linkedInv =
    data.inventory_item &&
    idPattern.test(String(data.inventory_item.id || '').trim()) &&
    (!data.inventory_item.unit_id || data.inventory_item.unit_id === safeUnitId)
      ? data.inventory_item
      : null;

  const salePayload = {
    id,
    council_id: safeCouncilId,
    council_name: (unit.council_name || '').trim().slice(0, 150),
    unit_id: safeUnitId,
    unit_name: (unit.name || '').trim().slice(0, 150),
    inventory_id: linkedInv ? String(linkedInv.id).trim().slice(0, 128) : '',
    item_name: safeItemName,
    quantity: qty,
    customer_name: String(data.customer_name || '').trim().slice(0, 150),
    customer_info: String(data.customer_info || '').trim().slice(0, 500),
    listed_price: listedPrice,
    amount_received: amountReceived,
    sale_date: safeSaleDate,
    appointment_date: String(data.appointment_date || '').trim().slice(0, 30),
    appointment_time: String(data.appointment_time || '').trim().slice(0, 30),
    description: String(data.description || '').trim().slice(0, 2000),
    product_type: safeProductType,
    ship_due_date: String(data.ship_due_date || '').trim().slice(0, 30),
    shipping_status: (String(data.shipping_status || 'Yeni sipariş').trim() || 'Yeni sipariş').slice(0, 50),
    is_shipped: data.is_shipped ? 1 : 0,
    shipped_at: String(data.shipped_at || '').trim().slice(0, 40),
    tracking_number: String(data.tracking_number || '').trim().slice(0, 120),
    is_completed: data.is_completed ? 1 : 0,
    completed_at: data.is_completed ? new Date().toISOString() : '',
    completed_by_name: data.is_completed ? actorName : '',
    reminder_sent_at: '',
    author_uid: actorUid,
    author_name: actorName,
    attachment_ids: safeAttachmentIds,
    is_archived: 0,
    created_at: serverTimestamp(),
  };

  try {
    if (linkedInv) {
      const batch = writeBatch(db);
      const rawPrevQty = Number(linkedInv.stock_quantity);
      const prevQty = Math.min(1000000, Math.max(0, Number.isFinite(rawPrevQty) ? rawPrevQty : 0));
      const nextQty = Math.min(1000000, Math.max(0, prevQty - qty));
      const safeInvId = String(linkedInv.id).trim();
      batch.update(doc(db, 'inventory_items', safeInvId), {
        stock_quantity: nextQty,
      });
      const histId = generateDocId('invh');
      batch.set(doc(db, 'inventory_history', histId), {
        id: histId,
        council_id: safeCouncilId,
        unit_id: safeUnitId,
        inventory_id: safeInvId,
        product_name: String(linkedInv.product_name || safeItemName).trim().slice(0, 200) || 'Ürün',
        change_amount: -qty,
        previous_qty: prevQty,
        new_qty: nextQty,
        reason: `Satış çıkışı (${String(data.customer_name || 'Müşteri').trim()})`.slice(0, 480),
        actor_uid: actorUid,
        actor_name: actorName,
        created_at: serverTimestamp(),
      });
      batch.set(doc(db, 'sales', id), salePayload);
      await batch.commit();
    } else {
      await setDoc(doc(db, 'sales', id), salePayload);
    }

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Satış Kaydedildi',
      description: `${unit.name} — ${safeItemName} (${qty} adet) · ${formatCurrency(amountReceived)} | Müşteri: ${data.customer_name}`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'sale',
      relatedEntityId: id,
      attachmentIds: safeAttachmentIds,
    });
  } catch (err) {
    const errPath = linkedInv ? `sales/${id}+inventory_items/${linkedInv.id}` : `sales/${id}`;
    const uidOk = auth.currentUser?.uid === actorUid ? 'E' : 'H';
    const verifOk = auth.currentUser?.emailVerified === true ? 'E' : 'H';
    const diag = `Rol: ${user.scope} · Stok: ${linkedInv ? 'Evet' : 'Hayir'} · BirimEslesme: ${user.unit_id === safeUnitId ? 'E' : 'H'} · Tur: ${safeProductType} · Ek: ${safeAttachmentIds.length} · UidOk: ${uidOk} · Verif: ${verifOk} · Adet: ${qty} · Tarih: ${safeSaleDate}`;
    handleFirestoreError(err, OperationType.CREATE, errPath, diag);
  }
}

export async function updateSaleShipping(
  user: PortalUser,
  sale: SaleRecord,
  patch: { shipping_status: ShippingStatus; is_shipped: boolean; tracking_number?: string }
): Promise<void> {
  try {
    await updateDoc(doc(db, 'sales', sale.id), {
      shipping_status: String(patch.shipping_status || 'Yeni sipariş').trim().slice(0, 50),
      is_shipped: patch.is_shipped ? 1 : 0,
      shipped_at: patch.is_shipped ? new Date().toISOString().slice(0, 10) : '',
      tracking_number: String(patch.tracking_number || sale.tracking_number || '').trim().slice(0, 120),
    });
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Kargo Durumu Güncellendi',
      description: `${sale.item_name} (${sale.customer_name}) -> ${patch.shipping_status}`,
      relatedEntityType: 'sale',
      relatedEntityId: sale.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function updateSale(
  user: PortalUser,
  sale: Partial<SaleRecord> & { id: string; council_id: string; unit_id: string },
  data: {
    item_name: string;
    quantity: number;
    customer_name: string;
    customer_info: string;
    listed_price: number;
    amount_received: number;
    sale_date: string;
    appointment_date: string;
    appointment_time?: string;
    description: string;
    product_type: 'fiziki' | 'dijital' | 'hizmet';
    ship_due_date: string;
    shipping_status: ShippingStatus;
    is_shipped: boolean;
    shipped_at: string;
    tracking_number: string;
    is_completed?: boolean;
    attachment_ids: string[];
  }
): Promise<void> {
  const safeItemName = String(data.item_name || '').trim().slice(0, 200);
  if (!safeItemName) {
    throw new Error('Ürün veya hizmet adı boş olamaz.');
  }

  const rawQty = Number(data.quantity);
  const qty = Math.min(100000, Math.max(1, Math.round(Number.isFinite(rawQty) ? rawQty : 1)));
  const rawListed = Number(data.listed_price);
  const listedPrice = Math.min(100000000, Math.max(0, Number.isFinite(rawListed) ? rawListed : 0));
  const rawAmount = Number(data.amount_received);
  const amountReceived = Math.min(100000000, Math.max(0, Number.isFinite(rawAmount) ? rawAmount : 0));
  const rawSaleDate = String(data.sale_date || '').trim();
  const safeSaleDate = (rawSaleDate.length >= 4 ? rawSaleDate : sale.sale_date || new Date().toISOString().slice(0, 10)).slice(0, 30);
  const safeProductType: 'fiziki' | 'dijital' | 'hizmet' =
    data.product_type === 'fiziki' || data.product_type === 'dijital' || data.product_type === 'hizmet'
      ? data.product_type
      : 'hizmet';
  const safeAttachmentIds = (Array.isArray(data.attachment_ids) ? data.attachment_ids : [])
    .map((x) => String(x || '').trim())
    .filter((x) => x.length >= 1 && x.length <= 128)
    .slice(0, 20);
  const actorName = (user.full_name || user.username || 'Yetkili').trim().slice(0, 120) || 'Yetkili';
  const wasCompleted = Number(sale.is_completed || 0) === 1;
  const nowCompleted = Boolean(data.is_completed);
  const nowIso = new Date().toISOString();

  const patch = {
    item_name: safeItemName,
    quantity: qty,
    customer_name: String(data.customer_name || '').trim().slice(0, 150),
    customer_info: String(data.customer_info || '').trim().slice(0, 500),
    listed_price: listedPrice,
    amount_received: amountReceived,
    sale_date: safeSaleDate,
    appointment_date: String(data.appointment_date || '').trim().slice(0, 30),
    appointment_time: String(data.appointment_time || '').trim().slice(0, 30),
    description: String(data.description || '').trim().slice(0, 2000),
    product_type: safeProductType,
    ship_due_date: String(data.ship_due_date || '').trim().slice(0, 30),
    shipping_status: (String(data.shipping_status || 'Yeni sipariş').trim() || 'Yeni sipariş').slice(0, 50),
    is_shipped: data.is_shipped ? 1 : 0,
    shipped_at: String(data.shipped_at || '').trim().slice(0, 40),
    tracking_number: String(data.tracking_number || '').trim().slice(0, 120),
    is_completed: nowCompleted ? 1 : 0,
    completed_at: nowCompleted
      ? (wasCompleted && sale.completed_at ? String(sale.completed_at).slice(0, 40) : nowIso)
      : '',
    completed_by_name: nowCompleted
      ? (wasCompleted && sale.completed_by_name ? String(sale.completed_by_name).slice(0, 120) : actorName)
      : '',
    attachment_ids: safeAttachmentIds,
  };

  try {
    await updateDoc(doc(db, 'sales', sale.id), patch);
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Satış Düzenlendi',
      description: `${actorName}, "${sale.unit_name || '-'}" birimine ait "${safeItemName}" (${qty} adet · ${formatCurrency(amountReceived)} | Müşteri: ${patch.customer_name || '-'}) satış kaydını düzenledi.`,
      councilName: sale.council_name || '',
      unitName: sale.unit_name || '',
      relatedEntityType: 'sale',
      relatedEntityId: sale.id,
      attachmentIds: safeAttachmentIds,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export function getSaleOverdueStatus(
  sale: Partial<SaleRecord>,
  now: Date = new Date()
): { overdue: boolean; reason: 'appointment' | 'shipping' | 'stale' | null; label: string } {
  if (Number(sale.is_archived || 0) === 1 || Number(sale.is_completed || 0) === 1) {
    return { overdue: false, reason: null, label: '' };
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  const todayStr = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

  // 1. Appointment date & optional time passed
  if (sale.appointment_date) {
    const appDate = String(sale.appointment_date).trim();
    const appTime = String(sale.appointment_time || '').trim();
    const timeMatch = appTime.match(/(\d{1,2})[:.](\d{2})/);
    if (timeMatch) {
      const hh = pad(Math.min(23, Math.max(0, Number(timeMatch[1]))));
      const mm = pad(Math.min(59, Math.max(0, Number(timeMatch[2]))));
      const dueTs = new Date(`${appDate}T${hh}:${mm}:00`).getTime();
      if (!Number.isNaN(dueTs) && now.getTime() >= dueTs) {
        return {
          overdue: true,
          reason: 'appointment',
          label: `Randevu zamanı geçti (${appDate} ${hh}:${mm})`,
        };
      }
      if (!Number.isNaN(dueTs)) {
        return { overdue: false, reason: null, label: '' };
      }
    } else if (appDate < todayStr) {
      return {
        overdue: true,
        reason: 'appointment',
        label: `Randevu tarihi geçti (${appDate})`,
      };
    } else {
      return { overdue: false, reason: null, label: '' };
    }
  }

  // 2. Physical shipping due date passed
  if (
    sale.product_type === 'fiziki' &&
    Number(sale.is_shipped || 0) === 0 &&
    sale.ship_due_date
  ) {
    const dueDate = String(sale.ship_due_date).trim();
    if (dueDate < todayStr) {
      return {
        overdue: true,
        reason: 'shipping',
        label: `Kargo / teslimat tarihi geçti (${dueDate})`,
      };
    }
    return { overdue: false, reason: null, label: '' };
  }

  // 3. Uncompleted sale older than 3 days (72h)
  if (sale.sale_date) {
    const saleTs = new Date(`${String(sale.sale_date).trim()}T12:00:00`).getTime();
    if (!Number.isNaN(saleTs)) {
      const diffDays = (now.getTime() - saleTs) / (1000 * 3600 * 24);
      if (diffDays >= 3) {
        return {
          overdue: true,
          reason: 'stale',
          label: `${Math.floor(diffDays)} gündür tamamlandı olarak işaretlenmedi`,
        };
      }
    }
  }

  return { overdue: false, reason: null, label: '' };
}

export async function toggleSaleCompleted(
  user: PortalUser,
  sale: Partial<SaleRecord> & { id: string; council_id: string; unit_id: string },
  completed: boolean
): Promise<void> {
  const nowIso = new Date().toISOString();
  const todayStr = nowIso.slice(0, 10);
  const actorName = (user.full_name || user.username || 'Yetkili').trim().slice(0, 120);
  const patch: Record<string, unknown> = completed
    ? {
        is_completed: 1,
        completed_at: nowIso,
        completed_by_name: actorName,
      }
    : {
        is_completed: 0,
        completed_at: '',
        completed_by_name: '',
      };

  if (completed && sale.product_type === 'fiziki') {
    patch.shipping_status = 'Tamamlandı';
    patch.is_shipped = 1;
    patch.shipped_at = String(sale.shipped_at || todayStr).slice(0, 40);
  }

  try {
    await updateDoc(doc(db, 'sales', sale.id), patch);
    await recordHighCouncilLog({
      actor: user,
      actionType: completed ? 'Satış Tamamlandı' : 'Satış Tamamlanma Geri Alındı',
      description: `${user.full_name}, ${sale.unit_name || '-'} birimindeki "${sale.item_name || 'Satış'}" (${sale.customer_name || '-'} · ${formatCurrency(Number(sale.amount_received || 0))}) kaydını ${completed ? 'tamamlandı olarak işaretledi' : 'tekrar bekliyor durumuna aldı'}.`,
      councilName: sale.council_name || '',
      unitName: sale.unit_name || '',
      relatedEntityType: 'sale',
      relatedEntityId: sale.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `sales/${sale.id}`);
  }
}

export async function checkAndSendOverdueSaleReminders(
  user: PortalUser,
  preloadedSales?: SaleRecord[]
): Promise<number> {
  // Only authorized viewers/managers who have permission to stamp reminder_sent_at
  const allowed =
    user.scope === 'top_executive' ||
    user.scope === 'high_council' ||
    user.scope === 'council_chair' ||
    user.scope === 'unit_head';
  if (!allowed) return 0;

  let candidates: SaleRecord[] = [];
  if (preloadedSales) {
    candidates = preloadedSales;
  } else {
    try {
      let q;
      if (isFullViewerUser(user)) {
        q = query(collection(db, 'sales'), limit(300));
      } else if (user.scope === 'council_chair' && user.council_id) {
        q = query(collection(db, 'sales'), where('council_id', '==', user.council_id), limit(200));
      } else if (user.unit_id) {
        q = query(collection(db, 'sales'), where('unit_id', '==', user.unit_id), limit(200));
      } else {
        return 0;
      }
      const snap = await getDocs(q);
      candidates = snap.docs.map((d) => ({
        ...(d.data() as Omit<SaleRecord, 'attachments' | 'created_at'>),
        attachments: [],
        created_at: tsToIso(d.data().created_at),
      }));
    } catch {
      return 0;
    }
  }

  const now = new Date();
  const dueList = candidates
    .filter(
      (s) =>
        Boolean(s.id) &&
        Number(s.is_archived || 0) === 0 &&
        Number(s.is_completed || 0) === 0 &&
        !s.reminder_sent_at &&
        getSaleOverdueStatus(s, now).overdue
    )
    .slice(0, 15);

  if (dueList.length === 0) return 0;

  const directory = await getActiveDirectory();
  let sentCount = 0;

  for (const sale of dueList) {
    const status = getSaleOverdueStatus(sale, now);
    if (!status.overdue) continue;
    const saleRef = doc(db, 'sales', sale.id);
    const stampIso = new Date().toISOString();
    let claimed = false;

    try {
      await runTransaction(db, async (tx) => {
        const snap = await tx.get(saleRef);
        if (!snap.exists()) return;
        const d = snap.data();
        if (
          Number(d.is_archived || 0) === 1 ||
          Number(d.is_completed || 0) === 1 ||
          Boolean(d.reminder_sent_at)
        ) {
          return;
        }
        tx.update(saleRef, { reminder_sent_at: stampIso });
        claimed = true;
      });
    } catch {
      claimed = false;
    }

    if (!claimed) continue;

    // Recipients: unit's authority (unit_head + author), council chair, and top executives
    const recipientUids = new Set<string>();
    if (sale.author_uid) recipientUids.add(sale.author_uid);
    for (const dirUser of directory) {
      if (dirUser.scope === 'top_executive') {
        recipientUids.add(dirUser.uid);
      } else if (dirUser.scope === 'council_chair' && dirUser.council_id === sale.council_id) {
        recipientUids.add(dirUser.uid);
      } else if (dirUser.scope === 'unit_head' && dirUser.unit_id === sale.unit_id) {
        recipientUids.add(dirUser.uid);
      }
    }

    const title =
      status.reason === 'appointment'
        ? `Randevu Uyarısı: ${sale.item_name}`
        : status.reason === 'shipping'
          ? `Teslimat / Kargo Uyarısı: ${sale.item_name}`
          : `Tamamlanmamış Satış: ${sale.item_name}`;
    const body = `${sale.unit_name || 'Birim'} — ${status.label}. Müşteri: ${sale.customer_name || '-'} (${formatCurrency(Number(sale.amount_received || 0))}). İşlem veya teslimat tamamlandıysa Satış Kayıtları bölümünden "Tamamlandı" olarak işaretleyin.`;

    await sendNotifications([...recipientUids], 'randevu', title, body, 'notifications');
    sentCount += 1;
  }

  return sentCount;
}

export type SaleArchiveKind = 'delete' | 'refund' | 'mistake';

export const SALE_ARCHIVE_META: Record<
  SaleArchiveKind,
  {
    buttonLabel: string;
    badgeLabel: string;
    tag: string;
    modalTitle: string;
    confirmLabel: string;
    logActionType: string;
    logVerb: string;
    stockReasonPrefix: string;
    defaultReason: string;
    placeholder: string;
  }
> = {
  delete: {
    buttonLabel: 'Satış Sil',
    badgeLabel: 'Silindi',
    tag: '[SATIŞ SİL]',
    modalTitle: 'Satış Kaydını Sil',
    confirmLabel: 'Evet, Satışı Sil',
    logActionType: 'Satış Silindi',
    logVerb: 'sildi',
    stockReasonPrefix: 'Satış silindi (stok iadesi)',
    defaultReason: 'Satış kaydı silindi',
    placeholder: 'Örn: Yanlışlıkla fazla girildi...',
  },
  refund: {
    buttonLabel: 'İptal / İade',
    badgeLabel: 'İptal / İade',
    tag: '[İPTAL / İADE]',
    modalTitle: 'Satış İptal / İade İşlemi',
    confirmLabel: 'İptal / İade Olarak Kaydet',
    logActionType: 'Satış İptal / İade',
    logVerb: 'iptal / iade olarak işaretledi',
    stockReasonPrefix: 'Satış iptal / iade (stok geri girişi)',
    defaultReason: 'Müşteri talebiyle iptal veya iade işlemi',
    placeholder: 'Örn: Müşteri siparişi iptal etti / iade alındı...',
  },
  mistake: {
    buttonLabel: 'Hatalı Satış',
    badgeLabel: 'Hatalı Satış',
    tag: '[HATALI SATIŞ]',
    modalTitle: 'Hatalı Satış Kaydını Sil',
    confirmLabel: 'Hatalı Satış Olarak Sil',
    logActionType: 'Hatalı Satış Silindi',
    logVerb: 'hatalı satış olarak sildi',
    stockReasonPrefix: 'Hatalı satış düzeltmesi (stok iadesi)',
    defaultReason: 'Hatalı veya mükerrer girilen satış kaydı',
    placeholder: 'Örn: Yanlış tutar/müşteri veya mükerrer giriş...',
  },
};

export function parseSaleArchiveInfo(rawReason?: string): {
  kind: SaleArchiveKind;
  label: string;
  detail: string;
} {
  const txt = String(rawReason || '').trim();
  const upper = txt.toUpperCase();
  if (upper.startsWith('[İPTAL / İADE]') || upper.startsWith('[IPTAL / IADE]')) {
    return {
      kind: 'refund',
      label: 'İptal / İade',
      detail: txt.replace(/^\[(?:İ|I)PTAL\s*\/\s*(?:İ|I)ADE\]\s*/i, '').trim(),
    };
  }
  if (upper.startsWith('[HATALI SATIŞ]') || upper.startsWith('[HATALI SATIS]')) {
    return {
      kind: 'mistake',
      label: 'Hatalı Satış',
      detail: txt.replace(/^\[HATALI SATI(?:Ş|S)\]\s*/i, '').trim(),
    };
  }
  if (upper.startsWith('[SATIŞ SİL]') || upper.startsWith('[SATIS SIL]')) {
    return {
      kind: 'delete',
      label: 'Silindi',
      detail: txt.replace(/^\[SATI(?:Ş|S) S(?:İ|I)L\]\s*/i, '').trim(),
    };
  }
  return {
    kind: 'delete',
    label: 'Silindi',
    detail: txt,
  };
}

export async function softDeleteSale(
  user: PortalUser,
  sale: Partial<SaleRecord> & { id: string; council_id: string; unit_id: string },
  reason: string,
  kind: SaleArchiveKind = 'delete'
): Promise<{ restoredStock: boolean }> {
  const meta = SALE_ARCHIVE_META[kind] || SALE_ARCHIVE_META.delete;
  const userReason = reason.trim() || meta.defaultReason;
  const cleanReason = `${meta.tag} ${userReason}`.slice(0, 480);
  const archivedAt = new Date().toISOString();
  let restoredStock = false;

  try {
    const actorName = (user.full_name || user.username || 'Yetkili').trim().slice(0, 120);
    const batch = writeBatch(db);
    batch.update(doc(db, 'sales', sale.id), {
      is_archived: 1,
      archived_by_name: actorName,
      archived_at: archivedAt,
      archive_reason: cleanReason,
    });

    if (sale.inventory_id) {
      const invSnap = await getDoc(doc(db, 'inventory_items', sale.inventory_id));
      if (invSnap.exists()) {
        const invData = invSnap.data();
        const prevQty = Math.min(1000000, Math.max(0, Number(invData.stock_quantity || 0)));
        const returnQty = Math.min(1000000, Math.max(1, Number(sale.quantity || 1)));
        const nextQty = Math.min(1000000, Math.max(0, prevQty + returnQty));
        batch.update(doc(db, 'inventory_items', sale.inventory_id), {
          stock_quantity: nextQty,
        });
        const histId = generateDocId('invh');
        batch.set(doc(db, 'inventory_history', histId), {
          id: histId,
          council_id: sale.council_id,
          unit_id: sale.unit_id,
          inventory_id: sale.inventory_id,
          product_name: String(invData.product_name || sale.item_name || 'Ürün').trim().slice(0, 200) || 'Ürün',
          change_amount: returnQty,
          previous_qty: prevQty,
          new_qty: nextQty,
          reason: `${meta.stockReasonPrefix} (${sale.customer_name || 'Müşteri'}): ${userReason}`.slice(0, 480),
          actor_uid: user.uid,
          actor_name: actorName,
          created_at: serverTimestamp(),
        });
        restoredStock = true;
      }
    }

    await batch.commit();

    await recordHighCouncilLog({
      actor: user,
      actionType: meta.logActionType,
      description: `${user.full_name}, ${sale.unit_name || '-'} birimindeki "${sale.item_name || 'Satış'}" (${sale.quantity || 1} adet · ${formatCurrency(Number(sale.amount_received || 0))} · Müşteri: ${sale.customer_name || '-'} · Tarih: ${sale.sale_date || '-'}) satış kaydını ${meta.logVerb}. İşlem: ${meta.buttonLabel}. Sebep: ${userReason}.${restoredStock ? ' Bağlı ürün stoğu iade edildi.' : ''}`,
      councilName: sale.council_name || '',
      unitName: sale.unit_name || '',
      relatedEntityType: 'sale',
      relatedEntityId: sale.id,
      attachmentIds: sale.attachment_ids,
    });

    return { restoredStock };
  } catch (err) {
    const errPath =
      restoredStock && sale.inventory_id
        ? `sales/${sale.id}+inventory_items/${sale.inventory_id}`
        : `sales/${sale.id}`;
    handleFirestoreError(err, OperationType.UPDATE, errPath);
  }
}

// =========================================================================
// AUDIT REPORTS, REPLIES & MINUTES
// =========================================================================

export async function listAuditReports(user: PortalUser): Promise<AuditReport[]> {
  try {
    const hasAuditAccess = hasUnitAuditPermission(user);
    const canSeeAll =
      isFullViewerUser(user) ||
      (hasAuditAccess && (user.unit_slug === 'denetim-birimi' || user.unit_slug === 'icra-birimi'));

    const qReports = canSeeAll
      ? query(collection(db, 'audit_reports'), limit(500))
      : hasAuditAccess && user.council_id
        ? query(collection(db, 'audit_reports'), where('council_id', '==', user.council_id), limit(500))
        : null;
    if (!qReports) return [];

    const qReplies = canSeeAll
      ? query(collection(db, 'audit_report_replies'), limit(1000))
      : query(collection(db, 'audit_report_replies'), where('council_id', '==', user.council_id), limit(1000));

    const qMinutes = canSeeAll
      ? query(collection(db, 'audit_minutes'), limit(500))
      : query(collection(db, 'audit_minutes'), where('council_id', '==', user.council_id), limit(500));

    const [repSnap, replySnap, minSnap] = await Promise.all([
      getDocs(qReports),
      getDocs(qReplies),
      getDocs(qMinutes),
    ]);

    const repliesByReport = new Map<string, AuditReportReply[]>();
    for (const d of replySnap.docs) {
      const raw = d.data();
      const repId = String(raw.report_id || '');
      const list = repliesByReport.get(repId) || [];
      list.push({
        ...(raw as Omit<AuditReportReply, 'created_at'>),
        created_at: tsToIso(raw.created_at),
      });
      repliesByReport.set(repId, list);
    }

    const minutesByReport = new Map<string, AuditMinute[]>();
    for (const d of minSnap.docs) {
      const raw = d.data();
      const repId = String(raw.report_id || '');
      const list = minutesByReport.get(repId) || [];
      list.push({
        ...(raw as Omit<AuditMinute, 'attachments' | 'created_at'>),
        attachments: await hydrateAttachments(raw.attachment_ids),
        created_at: tsToIso(raw.created_at),
      });
      minutesByReport.set(repId, list);
    }

    const reports = await Promise.all(
      repSnap.docs.map(async (d) => {
        const raw = d.data();
        const id = String(raw.id || d.id);
        const reps = repliesByReport.get(id) || [];
        reps.sort((a, b) => a.created_at.localeCompare(b.created_at));
        const mins = minutesByReport.get(id) || [];
        mins.sort((a, b) => b.minute_date.localeCompare(a.minute_date));
        return {
          ...(raw as Omit<AuditReport, 'attachments' | 'replies' | 'minutes' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          replies: reps,
          minutes: mins,
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return reports.sort((a, b) => b.report_date.localeCompare(a.report_date) || b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'audit_reports');
  }
}

export async function createAuditReport(
  user: PortalUser,
  unit: Unit,
  data: { title: string; report_date: string; description: string; body_text: string; attachment_ids: string[] }
): Promise<void> {
  const id = generateDocId('audit');
  try {
    await setDoc(doc(db, 'audit_reports', id), {
      id,
      council_id: unit.council_id,
      council_name: unit.council_name || 'Yüksek İdare Kurulu',
      unit_id: unit.id,
      unit_name: unit.name,
      title: data.title.trim(),
      report_date: data.report_date,
      description: data.description.trim(),
      body_text: data.body_text.trim(),
      author_uid: user.uid,
      author_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    const dir = await getActiveDirectory();
    const targets = dir
      .filter(
        (u) =>
          u.scope === 'top_executive' ||
          u.scope === 'high_council' ||
          u.council_id === unit.council_id ||
          u.unit_id === 'icra-birimi'
      )
      .map((u) => u.uid);
    await sendNotifications(
      targets,
      'rapor_yanit',
      `Yeni Denetim Raporu: ${data.title}`,
      `${user.full_name} tarafından yeni bir denetim raporu gönderildi.`,
      'unit'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Denetim Raporu Gönderildi',
      description: `${data.title}: ${data.description || data.body_text.slice(0, 140)}`,
      councilName: unit.council_name || 'Yüksek İdare Kurulu',
      unitName: unit.name,
      relatedEntityType: 'audit_report',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_reports/${id}`);
  }
}

export async function replyAuditReport(
  user: PortalUser,
  report: AuditReport,
  replyText: string
): Promise<void> {
  const id = generateDocId('arply');
  try {
    await setDoc(doc(db, 'audit_report_replies', id), {
      id,
      council_id: report.council_id,
      report_id: report.id,
      author_uid: user.uid,
      author_name: user.full_name,
      author_title: user.custom_title || user.role_title,
      reply_text: replyText.trim(),
      created_at: serverTimestamp(),
    });

    const dir = await getActiveDirectory();
    const targets = dir
      .filter(
        (u) =>
          u.scope === 'top_executive' ||
          u.unit_id === 'denetim-birimi' ||
          u.council_id === report.council_id
      )
      .map((u) => u.uid);
    await sendNotifications(
      targets,
      'rapor_yanit',
      `Denetim Raporu Yanıtlandı: ${report.title}`,
      `${user.full_name} rapora yanıt yazdı.`,
      'unit'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Denetim Raporu Yanıtlandı',
      description: `${report.title} raporuna yanıt: ${replyText.slice(0, 160)}`,
      relatedEntityType: 'audit_report',
      relatedEntityId: report.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_report_replies/${id}`);
  }
}

export async function createAuditMinute(
  user: PortalUser,
  unit: Unit,
  report: AuditReport,
  data: { title: string; minute_date: string; body_text: string; attachment_ids: string[] }
): Promise<void> {
  const id = generateDocId('min');
  try {
    await setDoc(doc(db, 'audit_minutes', id), {
      id,
      council_id: report.council_id,
      unit_id: unit.id,
      report_id: report.id,
      report_title: report.title,
      title: data.title.trim(),
      minute_date: data.minute_date,
      body_text: data.body_text.trim(),
      author_uid: user.uid,
      author_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    const dir = await getActiveDirectory();
    const targets = dir
      .filter(
        (u) =>
          u.scope === 'top_executive' ||
          u.scope === 'high_council' ||
          u.unit_id === 'denetim-birimi' ||
          (u.scope === 'council_chair' && u.council_id === report.council_id)
      )
      .map((u) => u.uid);
    await sendNotifications(
      targets,
      'rapor_yanit',
      `Yeni İcra Tutanağı: ${data.title}`,
      `${report.title} raporu için İcra Birimi tutanak düzenledi.`,
      'unit'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'İcra Tutanağı Oluşturuldu',
      description: `${report.title} -> ${data.title}`,
      councilName: unit.council_name || 'Yüksek İdare Kurulu',
      unitName: unit.name,
      relatedEntityType: 'audit_minute',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_minutes/${id}`);
  }
}

// =========================================================================
// MARKETING GOALS & STRATEGIES
// =========================================================================

export async function listMarketingData(
  user: PortalUser,
  unitId: string,
  councilId: string
): Promise<{ goals: MarketingGoal[]; strategies: MarketingStrategy[] }> {
  try {
    const qG = isFullViewerUser(user)
      ? query(collection(db, 'marketing_goals'), limit(500))
      : user.scope === 'council_chair'
        ? query(collection(db, 'marketing_goals'), where('council_id', '==', councilId), limit(500))
        : query(collection(db, 'marketing_goals'), where('unit_id', '==', unitId), limit(500));

    const qS = isFullViewerUser(user)
      ? query(collection(db, 'marketing_strategies'), limit(500))
      : user.scope === 'council_chair'
        ? query(collection(db, 'marketing_strategies'), where('council_id', '==', councilId), limit(500))
        : query(collection(db, 'marketing_strategies'), where('unit_id', '==', unitId), limit(500));

    const [gSnap, sSnap] = await Promise.all([getDocs(qG), getDocs(qS)]);
    const goals = gSnap.docs.map((d) => ({
      ...(d.data() as Omit<MarketingGoal, 'created_at'>),
      created_at: tsToIso(d.data().created_at),
    }));
    const strategies = await Promise.all(
      sSnap.docs.map(async (d) => {
        const raw = d.data();
        return {
          ...(raw as Omit<MarketingStrategy, 'attachments' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    goals.sort((a, b) => b.target_date.localeCompare(a.target_date));
    strategies.sort((a, b) => b.campaign_date.localeCompare(a.campaign_date));
    return { goals, strategies };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'marketing_goals');
  }
}

function sanitizeMarketingGoalItems(items?: MarketingGoalItem[]): MarketingGoalItem[] {
  if (!Array.isArray(items)) return [];
  const cleaned: MarketingGoalItem[] = [];
  for (const raw of items) {
    const text = String(raw?.text || '').trim().slice(0, 400);
    if (!text) continue;
    const item: MarketingGoalItem = {
      id: String(raw?.id || generateDocId('gi')).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || generateDocId('gi'),
      text,
      completed: Boolean(raw?.completed),
    };
    const startDate = String(raw?.start_date || '').trim().slice(0, 30);
    if (startDate) item.start_date = startDate;
    const duration = String(raw?.duration_label || '').trim().slice(0, 80);
    if (duration) item.duration_label = duration;
    const targetMonth = String(raw?.target_month || '').trim().slice(0, 2);
    if (/^(0[1-9]|1[0-2])$/.test(targetMonth)) item.target_month = targetMonth;
    const cId = String(raw?.assigned_council_id || '').trim().slice(0, 128);
    if (cId) item.assigned_council_id = cId;
    const cName = String(raw?.assigned_council_name || '').trim().slice(0, 150);
    if (cName) item.assigned_council_name = cName;
    const uId = String(raw?.assigned_unit_id || '').trim().slice(0, 128);
    if (uId) item.assigned_unit_id = uId;
    const uName = String(raw?.assigned_unit_name || '').trim().slice(0, 150);
    if (uName) item.assigned_unit_name = uName;
    if (Array.isArray(raw?.transferred_months) && raw.transferred_months.length > 0) {
      item.transferred_months = Array.from(
        new Set(raw.transferred_months.map((m) => String(m || '').trim().slice(0, 10)).filter(Boolean))
      ).slice(0, 24);
    }
    cleaned.push(item);
    if (cleaned.length >= 100) break;
  }
  return cleaned;
}

function formatGoalItemsForMessage(items?: MarketingGoalItem[]): string {
  if (!Array.isArray(items) || items.length === 0) return '';
  const lines = items.map((it, idx) => {
    const meta: string[] = [];
    if (it.start_date) meta.push(`Başlama: ${it.start_date}`);
    if (it.duration_label) meta.push(`Süre: ${it.duration_label}`);
    if (it.assigned_unit_name) meta.push(`Birim: ${it.assigned_unit_name}`);
    else if (it.assigned_council_name) meta.push(`Kurul: ${it.assigned_council_name}`);
    return `${idx + 1}. [${it.completed ? 'x' : ' '}] ${it.text}${meta.length ? ` (${meta.join(' · ')})` : ''}`;
  });
  return `Hedef Maddeleri:\n${lines.join('\n')}`;
}

export function computeCompletionFromItems(items: MarketingGoalItem[], fallbackRate = 0): number {
  if (!items.length) return Math.min(100, Math.max(0, Math.round(Number(fallbackRate || 0))));
  const done = items.filter((i) => i.completed).length;
  return Math.round((done / items.length) * 100);
}

export async function createMarketingGoal(
  user: PortalUser,
  unit: Unit,
  data: {
    goal_type?: 'yillik' | 'aylik';
    target_year?: string;
    period_month?: string;
    title: string;
    description: string;
    start_date?: string;
    duration_label?: string;
    target_date: string;
    parent_annual_goal_id?: string;
    parent_annual_goal_title?: string;
    assigned_council_id?: string;
    assigned_council_name?: string;
    assigned_unit_id?: string;
    assigned_unit_name?: string;
    items?: MarketingGoalItem[];
    status: string;
    completion_rate: number;
  }
): Promise<string> {
  const id = generateDocId('goal');
  const goalType: 'yillik' | 'aylik' = data.goal_type === 'yillik' ? 'yillik' : 'aylik';
  const targetYear =
    String(data.target_year || '').trim().slice(0, 4) ||
    String(data.period_month || '').trim().slice(0, 4) ||
    String(data.target_date || '').trim().slice(0, 4) ||
    String(new Date().getFullYear());
  const safePeriod =
    goalType === 'yillik'
      ? `${targetYear}-YIL`
      : String(data.period_month || '').trim().slice(0, 7) ||
        String(data.target_date || '').trim().slice(0, 7) ||
        new Date().toISOString().slice(0, 7);
  const safeTitle = data.title.trim().slice(0, 200);
  if (!safeTitle) throw new Error('Hedef başlığı boş bırakılamaz.');
  const safeItems = sanitizeMarketingGoalItems(data.items);
  const rate =
    safeItems.length > 0 && Number(data.completion_rate || 0) === 0
      ? computeCompletionFromItems(safeItems, 0)
      : Math.min(100, Math.max(0, Math.round(Number(data.completion_rate || 0))));

  const docData: Record<string, unknown> = {
    id,
    council_id: unit.council_id,
    unit_id: unit.id,
    goal_type: goalType,
    target_year: targetYear,
    period_month: safePeriod,
    title: safeTitle,
    description: data.description.trim().slice(0, 2000),
    start_date: String(data.start_date || '').trim().slice(0, 30),
    duration_label: String(data.duration_label || '').trim().slice(0, 80),
    target_date: String(data.target_date || (goalType === 'yillik' ? `${targetYear}-12-31` : `${safePeriod}-28`)).slice(0, 30),
    parent_annual_goal_id: String(data.parent_annual_goal_id || '').trim().slice(0, 128),
    parent_annual_goal_title: String(data.parent_annual_goal_title || '').trim().slice(0, 200),
    assigned_council_id: String(data.assigned_council_id || '').trim().slice(0, 128),
    assigned_council_name: String(data.assigned_council_name || '').trim().slice(0, 150),
    assigned_unit_id: String(data.assigned_unit_id || '').trim().slice(0, 128),
    assigned_unit_name: String(data.assigned_unit_name || '').trim().slice(0, 150),
    items: safeItems,
    status: String(data.status || 'Planlandı').slice(0, 40),
    completion_rate: rate,
    sent_targets: [],
    author_uid: user.uid,
    author_name: (user.full_name || user.username || 'Yetkili').slice(0, 120),
    created_at: serverTimestamp(),
  };

  try {
    await setDoc(doc(db, 'marketing_goals', id), docData);
    await recordHighCouncilLog({
      actor: user,
      actionType: goalType === 'yillik' ? 'Yıllık Kampanya Hedefi Eklendi' : 'Aylık Kampanya Hedefi Eklendi',
      description: `${formatPeriodMonthTR(safePeriod)} — ${safeTitle} (${safeItems.length} madde · ${data.status})`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'marketing_goal',
      relatedEntityId: id,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `marketing_goals/${id}`);
  }
}

export async function updateMarketingGoal(
  user: PortalUser,
  goalId: string,
  patch: {
    goal_type?: 'yillik' | 'aylik';
    target_year?: string;
    period_month?: string;
    title?: string;
    description?: string;
    start_date?: string;
    duration_label?: string;
    target_date?: string;
    parent_annual_goal_id?: string;
    parent_annual_goal_title?: string;
    assigned_council_id?: string;
    assigned_council_name?: string;
    assigned_unit_id?: string;
    assigned_unit_name?: string;
    items?: MarketingGoalItem[];
    status: string;
    completion_rate: number;
  }
): Promise<void> {
  try {
    const payload: Record<string, unknown> = {
      status: String(patch.status || 'Planlandı').slice(0, 40),
      completion_rate: Math.min(100, Math.max(0, Math.round(Number(patch.completion_rate || 0)))),
    };
    if (patch.goal_type !== undefined) {
      payload.goal_type = patch.goal_type === 'yillik' ? 'yillik' : 'aylik';
    }
    if (patch.target_year !== undefined) {
      payload.target_year = String(patch.target_year).trim().slice(0, 4);
    }
    if (patch.period_month !== undefined) {
      payload.period_month = String(patch.period_month).trim().slice(0, 10);
    }
    if (patch.title !== undefined) {
      const cleanTitle = patch.title.trim().slice(0, 200);
      if (!cleanTitle) throw new Error('Hedef başlığı boş olamaz.');
      payload.title = cleanTitle;
    }
    if (patch.description !== undefined) {
      payload.description = patch.description.trim().slice(0, 2000);
    }
    if (patch.start_date !== undefined) {
      payload.start_date = String(patch.start_date).trim().slice(0, 30);
    }
    if (patch.duration_label !== undefined) {
      payload.duration_label = String(patch.duration_label).trim().slice(0, 80);
    }
    if (patch.target_date !== undefined) {
      payload.target_date = String(patch.target_date).trim().slice(0, 30);
    }
    if (patch.parent_annual_goal_id !== undefined) {
      payload.parent_annual_goal_id = String(patch.parent_annual_goal_id).trim().slice(0, 128);
    }
    if (patch.parent_annual_goal_title !== undefined) {
      payload.parent_annual_goal_title = String(patch.parent_annual_goal_title).trim().slice(0, 200);
    }
    if (patch.assigned_council_id !== undefined) {
      payload.assigned_council_id = String(patch.assigned_council_id).trim().slice(0, 128);
    }
    if (patch.assigned_council_name !== undefined) {
      payload.assigned_council_name = String(patch.assigned_council_name).trim().slice(0, 150);
    }
    if (patch.assigned_unit_id !== undefined) {
      payload.assigned_unit_id = String(patch.assigned_unit_id).trim().slice(0, 128);
    }
    if (patch.assigned_unit_name !== undefined) {
      payload.assigned_unit_name = String(patch.assigned_unit_name).trim().slice(0, 150);
    }
    if (patch.items !== undefined) {
      payload.items = sanitizeMarketingGoalItems(patch.items);
    }
    await updateDoc(doc(db, 'marketing_goals', goalId), payload);
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Hedef Güncellendi',
      description: `${patch.title ? `${patch.title} · ` : ''}Hedef #${goalId} -> ${patch.status} (%${payload.completion_rate})`,
      relatedEntityType: 'marketing_goal',
      relatedEntityId: goalId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `marketing_goals/${goalId}`);
  }
}

export async function transferAnnualGoalToMonths(
  user: PortalUser,
  unit: Unit,
  annualGoal: MarketingGoal,
  options: {
    targetYear: string;
    selectedItemIds: string[];
    targetMonths: string[]; // '01'..'12'
    mode: 'split_even' | 'copy_all' | 'by_item_month';
    itemMonthMap?: Record<string, string>; // itemId -> '01'..'12'
    titlePrefix?: string;
    assignedCouncilId?: string;
    assignedCouncilName?: string;
    assignedUnitId?: string;
    assignedUnitName?: string;
    autoDispatchToAssigned?: boolean;
    councils?: Council[];
    units?: Unit[];
    directoryUsers?: DirectoryUser[];
  }
): Promise<{ createdCount: number; createdGoalIds: string[]; months: string[] }> {
  const targetYear = String(options.targetYear || annualGoal.target_year || annualGoal.period_month.slice(0, 4) || new Date().getFullYear()).slice(0, 4);
  const allItems = sanitizeMarketingGoalItems(annualGoal.items);
  const chosenItems =
    options.selectedItemIds.length > 0
      ? allItems.filter((it) => options.selectedItemIds.includes(it.id))
      : allItems;

  const sortedUniqueMonths = Array.from(
    new Set(options.targetMonths.filter((m) => /^(0[1-9]|1[0-2])$/.test(m)))
  ).sort();

  if (options.mode !== 'by_item_month' && sortedUniqueMonths.length === 0) {
    throw new Error('Lütfen aktarım yapılacak en az bir ay seçin.');
  }

  // Build month -> items bucket
  const buckets = new Map<string, MarketingGoalItem[]>();

  if (options.mode === 'by_item_month') {
    for (const it of chosenItems) {
      const m = options.itemMonthMap?.[it.id] || it.target_month || '';
      if (!/^(0[1-9]|1[0-2])$/.test(m)) continue;
      const arr = buckets.get(m) || [];
      arr.push({ ...it, target_month: m });
      buckets.set(m, arr);
    }
    if (buckets.size === 0) {
      throw new Error('Seçili maddeler için geçerli bir hedef ay belirlenmedi.');
    }
  } else if (options.mode === 'copy_all') {
    for (const m of sortedUniqueMonths) {
      buckets.set(
        m,
        chosenItems.map((it) => ({ ...it, target_month: m }))
      );
    }
  } else {
    // split_even: distribute items evenly across chosen months
    sortedUniqueMonths.forEach((m) => buckets.set(m, []));
    chosenItems.forEach((it, idx) => {
      const m = sortedUniqueMonths[idx % sortedUniqueMonths.length];
      buckets.get(m)!.push({ ...it, target_month: m });
    });
  }

  const assignedCouncilId = String(options.assignedCouncilId ?? annualGoal.assigned_council_id ?? '').trim().slice(0, 128);
  const assignedCouncilName = String(options.assignedCouncilName ?? annualGoal.assigned_council_name ?? '').trim().slice(0, 150);
  const assignedUnitId = String(options.assignedUnitId ?? annualGoal.assigned_unit_id ?? '').trim().slice(0, 128);
  const assignedUnitName = String(options.assignedUnitName ?? annualGoal.assigned_unit_name ?? '').trim().slice(0, 150);

  const createdGoalIds: string[] = [];
  const transferredMonthsResult: string[] = [];
  const itemTransferredTo = new Map<string, Set<string>>();

  const orderedBuckets = Array.from(buckets.entries()).sort((a, b) => a[0].localeCompare(b[0]));
  for (const [mm, monthItems] of orderedBuckets) {
    const period = `${targetYear}-${mm}`;
    const lastDay = new Date(Number(targetYear), Number(mm), 0).getDate();
    const monthStart = `${period}-01`;
    const monthEnd = `${period}-${String(lastDay).padStart(2, '0')}`;
    const startDate =
      annualGoal.start_date && annualGoal.start_date > monthStart && annualGoal.start_date <= monthEnd
        ? annualGoal.start_date
        : monthStart;

    const clonedItems: MarketingGoalItem[] = monthItems.map((it) => {
      const set = itemTransferredTo.get(it.id) || new Set<string>();
      set.add(period);
      itemTransferredTo.set(it.id, set);
      return {
        ...it,
        id: generateDocId('gi'),
        completed: false,
        target_month: mm,
        start_date: it.start_date && it.start_date >= monthStart && it.start_date <= monthEnd ? it.start_date : startDate,
      };
    });

    const baseTitle = (options.titlePrefix || annualGoal.title).trim();
    const derivedTitle = `${baseTitle} (${formatPeriodMonthTR(period)})`.slice(0, 200);

    const newGoalId = await createMarketingGoal(user, unit, {
      goal_type: 'aylik',
      target_year: targetYear,
      period_month: period,
      title: derivedTitle,
      description: annualGoal.description || '',
      start_date: startDate,
      duration_label: annualGoal.duration_label || '1 Ay',
      target_date: monthEnd,
      parent_annual_goal_id: annualGoal.id,
      parent_annual_goal_title: annualGoal.title.slice(0, 200),
      assigned_council_id: assignedCouncilId,
      assigned_council_name: assignedCouncilName,
      assigned_unit_id: assignedUnitId,
      assigned_unit_name: assignedUnitName,
      items: clonedItems,
      status: 'Planlandı',
      completion_rate: 0,
    });

    createdGoalIds.push(newGoalId);
    transferredMonthsResult.push(period);

    if (options.autoDispatchToAssigned && (assignedUnitId || assignedCouncilId)) {
      const derivedGoal: MarketingGoal = {
        id: newGoalId,
        council_id: unit.council_id,
        unit_id: unit.id,
        unit_name: unit.name,
        council_name: unit.council_name,
        goal_type: 'aylik',
        target_year: targetYear,
        period_month: period,
        title: derivedTitle,
        description: annualGoal.description || '',
        start_date: startDate,
        duration_label: annualGoal.duration_label || '1 Ay',
        target_date: monthEnd,
        parent_annual_goal_id: annualGoal.id,
        parent_annual_goal_title: annualGoal.title,
        assigned_council_id: assignedCouncilId,
        assigned_council_name: assignedCouncilName,
        assigned_unit_id: assignedUnitId,
        assigned_unit_name: assignedUnitName,
        items: clonedItems,
        status: 'Planlandı',
        completion_rate: 0,
        sent_targets: [],
        author_uid: user.uid,
        author_name: user.full_name || user.username || 'Yetkili',
        created_at: new Date().toISOString(),
      };
      if (assignedUnitId) {
        await sendMarketingGoal(
          user,
          derivedGoal,
          options.councils || [],
          options.units || [],
          options.directoryUsers || [],
          {
            target_type: 'unit',
            target_ids: [assignedUnitId],
            note: `Yıllık hedeften (${annualGoal.title}) aylık plana aktarıldı.`,
          }
        );
      }
      if (assignedCouncilId) {
        await sendMarketingGoal(
          user,
          derivedGoal,
          options.councils || [],
          options.units || [],
          options.directoryUsers || [],
          {
            target_type: 'council',
            target_ids: [assignedCouncilId],
            note: `Yıllık hedeften (${annualGoal.title}) aylık plana aktarıldı.`,
          }
        );
      }
    }
  }

  // Record transfer metadata on the parent annual goal's items
  if (allItems.length > 0 && itemTransferredTo.size > 0) {
    const updatedAnnualItems = allItems.map((it) => {
      const added = itemTransferredTo.get(it.id);
      if (!added) return it;
      const merged = Array.from(new Set([...(it.transferred_months || []), ...Array.from(added)])).sort().slice(0, 24);
      return { ...it, transferred_months: merged };
    });
    await updateDoc(doc(db, 'marketing_goals', annualGoal.id), {
      items: updatedAnnualItems,
    });
  }

  await recordHighCouncilLog({
    actor: user,
    actionType: 'Yıllık Hedef Aylık Hedeflere Aktarıldı',
    description: `"${annualGoal.title}" -> ${transferredMonthsResult.map(formatPeriodMonthTR).join(', ')} (${createdGoalIds.length} aylık hedef)`,
    councilName: unit.council_name || '',
    unitName: unit.name,
    relatedEntityType: 'marketing_goal',
    relatedEntityId: annualGoal.id,
  });

  return {
    createdCount: createdGoalIds.length,
    createdGoalIds,
    months: transferredMonthsResult,
  };
}

export async function listAssignedMarketingGoals(
  user: PortalUser,
  unitId: string,
  councilId: string
): Promise<MarketingGoal[]> {
  try {
    const results = new Map<string, MarketingGoal>();
    if (unitId) {
      const qU = query(
        collection(db, 'marketing_goals'),
        where('assigned_unit_id', '==', unitId),
        limit(100)
      );
      const snapU = await getDocs(qU);
      snapU.docs.forEach((d) => {
        results.set(d.id, {
          ...(d.data() as Omit<MarketingGoal, 'created_at'>),
          created_at: tsToIso(d.data().created_at),
        });
      });
    }
    if (councilId && (isFullViewerUser(user) || user.scope === 'council_chair')) {
      const qC = query(
        collection(db, 'marketing_goals'),
        where('assigned_council_id', '==', councilId),
        limit(100)
      );
      const snapC = await getDocs(qC);
      snapC.docs.forEach((d) => {
        results.set(d.id, {
          ...(d.data() as Omit<MarketingGoal, 'created_at'>),
          created_at: tsToIso(d.data().created_at),
        });
      });
    }
    return Array.from(results.values()).sort((a, b) =>
      (a.target_date || '').localeCompare(b.target_date || '')
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'marketing_goals');
  }
}

export async function sendMarketingGoal(
  user: PortalUser,
  goal: MarketingGoal,
  councils: Council[],
  units: Unit[],
  directoryUsers: DirectoryUser[],
  options: {
    target_type: 'person' | 'unit' | 'council';
    target_ids: string[];
    note?: string;
  }
): Promise<number> {
  if (!options.target_ids.length) {
    throw new Error('Lütfen en az bir kişi, birim veya kurul seçin.');
  }

  const nowIso = new Date().toISOString();
  const cleanNote = String(options.note || '').trim().slice(0, 1000);
  const isAnnual = goal.goal_type === 'yillik';
  const typeLabel = isAnnual ? 'Yıllık Ana Hedef' : 'Aylık Hedef';
  const periodLabel = formatPeriodMonthTR(goal.period_month);
  const senderName = (user.full_name || user.username || 'Yetkili').trim().slice(0, 120);
  const senderTitle = (user.custom_title || user.role_title || 'Yetkili').trim().slice(0, 120);
  const itemsText = formatGoalItemsForMessage(goal.items);
  const messageBody = [
    `Tür: ${typeLabel}`,
    `Dönem: ${periodLabel}`,
    `Hedef: ${goal.title}`,
    goal.parent_annual_goal_title ? `Bağlı Yıllık Hedef: ${goal.parent_annual_goal_title}` : '',
    goal.start_date ? `Uygulanmaya Başlanma Tarihi: ${goal.start_date}` : '',
    goal.duration_label ? `Uygulama Süresi: ${goal.duration_label}` : '',
    goal.target_date ? `Hedef / Bitiş Tarihi: ${goal.target_date}` : '',
    goal.assigned_council_name ? `İlerleyecek Kurul: ${goal.assigned_council_name}` : '',
    goal.assigned_unit_name ? `İlerleyecek Birim: ${goal.assigned_unit_name}` : '',
    `Durum: ${goal.status} (%${goal.completion_rate})`,
    goal.description ? `Açıklama: ${goal.description}` : '',
    itemsText,
    cleanNote ? `Gönderim Notu: ${cleanNote}` : '',
  ]
    .filter(Boolean)
    .join('\n');

  const existingHistory = Array.isArray(goal.sent_targets) ? goal.sent_targets : [];
  const newDispatches: MarketingGoalDispatch[] = [];
  const notifyUids: string[] = [];
  const createdLabels: string[] = [];

  try {
    const activeDir = directoryUsers.length > 0 ? directoryUsers : await getActiveDirectory();

    if (options.target_type === 'person') {
      for (const targetUid of options.target_ids) {
        const target = activeDir.find((d) => d.uid === targetUid);
        const targetName = target?.full_name || target?.username || targetUid;
        createdLabels.push(targetName);
        notifyUids.push(targetUid);
        newDispatches.push({
          id: generateDocId('gd'),
          target_type: 'person',
          target_id: targetUid,
          target_name: targetName.slice(0, 120),
          note: cleanNote.slice(0, 240),
          sent_by_uid: user.uid,
          sent_by_name: senderName,
          sent_at: nowIso,
        });
      }
      await sendNotifications(
        notifyUids,
        'duyuru',
        `${typeLabel}: ${goal.title} (${periodLabel})`,
        messageBody.slice(0, 1800),
        'notifications'
      );
    } else {
      const batch = writeBatch(db);
      for (const targetId of options.target_ids) {
        const dirId = generateDocId('dir');
        let targetCouncilId = '';
        let targetCouncilName = '';
        let targetUnitId = '';
        let targetUnitName = '';
        let targetLabel = targetId;

        if (options.target_type === 'council') {
          const c = councils.find((x) => x.id === targetId);
          targetCouncilId = targetId;
          targetCouncilName = c?.name || targetId;
          targetLabel = targetCouncilName;
          activeDir
            .filter(
              (u) =>
                u.council_id === targetCouncilId &&
                (u.scope === 'council_chair' || u.scope === 'unit_head')
            )
            .forEach((u) => notifyUids.push(u.uid));
        } else {
          const uObj = units.find((x) => x.id === targetId);
          targetUnitId = targetId;
          targetUnitName = uObj?.name || targetId;
          targetCouncilId = uObj?.council_id || '';
          targetCouncilName = uObj?.council_name || '';
          targetLabel = targetUnitName;
          activeDir.filter((u) => u.unit_id === targetUnitId).forEach((u) => notifyUids.push(u.uid));
        }

        createdLabels.push(targetLabel);
        newDispatches.push({
          id: generateDocId('gd'),
          target_type: options.target_type,
          target_id: targetId,
          target_name: targetLabel.slice(0, 120),
          note: cleanNote.slice(0, 240),
          sent_by_uid: user.uid,
          sent_by_name: senderName,
          sent_at: nowIso,
        });

        batch.set(doc(db, 'directives', dirId), {
          id: dirId,
          sender_uid: user.uid,
          sender_name: senderName,
          sender_title: senderTitle,
          sender_unit_id: user.unit_id || goal.unit_id || '',
          sender_unit_name: user.unit_name || 'Reklam ve Kampanya Yönetim Birimi',
          target_type: options.target_type,
          target_council_id: targetCouncilId,
          target_council_name: targetCouncilName,
          target_unit_id: targetUnitId,
          target_unit_name: targetUnitName,
          title: `${typeLabel} (${periodLabel}): ${goal.title}`.slice(0, 200),
          body_text: messageBody.slice(0, 7500),
          is_read: 0,
          read_at: '',
          read_by_name: '',
          attachment_ids: [],
          created_at: serverTimestamp(),
        });
      }

      await batch.commit();

      if (notifyUids.length > 0) {
        await sendNotifications(
          notifyUids,
          'talimat',
          `${typeLabel} İletildi: ${goal.title} (${periodLabel})`,
          `${senderName} tarafından "${goal.title}" hedefi iletildi.`,
          'directives'
        );
      }
    }

    const mergedHistory = [...newDispatches, ...existingHistory].slice(0, 30);
    await updateDoc(doc(db, 'marketing_goals', goal.id), {
      sent_targets: mergedHistory,
    });

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Kampanya Hedefi Gönderildi',
      description: `${periodLabel} · "${goal.title}" -> ${createdLabels.join(', ')}${cleanNote ? ` (Not: ${cleanNote.slice(0, 120)})` : ''}`,
      councilName: goal.council_name || '',
      unitName: goal.unit_name || 'Reklam ve Kampanya Yönetim Birimi',
      relatedEntityType: 'marketing_goal',
      relatedEntityId: goal.id,
    });

    return options.target_ids.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `marketing_goals/${goal.id}`);
  }
}

export async function createMarketingStrategy(
  user: PortalUser,
  unit: Unit,
  data: { title: string; description: string; campaign_date: string; attachment_ids: string[] }
): Promise<void> {
  const id = generateDocId('strat');
  try {
    await setDoc(doc(db, 'marketing_strategies', id), {
      id,
      council_id: unit.council_id,
      unit_id: unit.id,
      title: data.title.trim(),
      description: data.description.trim(),
      campaign_date: data.campaign_date,
      author_uid: user.uid,
      author_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Reklam Stratejisi Kaydedildi',
      description: `${data.title}`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'marketing_strategy',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `marketing_strategies/${id}`);
  }
}

// =========================================================================
// BUDGET & FINANCIAL ENTRIES WITH IMMUTABLE REVISIONS
// =========================================================================

export async function listFinancialEntries(
  user: PortalUser,
  unitId: string,
  councilId: string,
  periodMonth: string
): Promise<{ entries: FinancialEntry[]; allEntries: FinancialEntry[]; periods: string[] }> {
  try {
    const qEntries = isFullViewerUser(user)
      ? query(collection(db, 'financial_entries'), limit(1000))
      : user.scope === 'council_chair'
        ? query(collection(db, 'financial_entries'), where('council_id', '==', councilId), limit(1000))
        : query(collection(db, 'financial_entries'), where('unit_id', '==', unitId), limit(1000));

    const qRevs = isFullViewerUser(user)
      ? query(collection(db, 'financial_revisions'), limit(1000))
      : user.scope === 'council_chair'
        ? query(collection(db, 'financial_revisions'), where('council_id', '==', councilId), limit(1000))
        : query(collection(db, 'financial_revisions'), where('unit_id', '==', unitId), limit(1000));

    const [eSnap, rSnap] = await Promise.all([getDocs(qEntries), getDocs(qRevs)]);

    const revMap = new Map<string, FinancialRevision[]>();
    for (const d of rSnap.docs) {
      const raw = d.data();
      const eid = String(raw.entry_id || '');
      const arr = revMap.get(eid) || [];
      arr.push({
        ...(raw as Omit<FinancialRevision, 'created_at'>),
        created_at: tsToIso(raw.created_at),
      });
      revMap.set(eid, arr);
    }

    const periodSet = new Set<string>();
    const manualEntries: FinancialEntry[] = await Promise.all(
      eSnap.docs.map(async (d) => {
        const raw = d.data();
        const pm = String(raw.period_month || '');
        if (pm) periodSet.add(pm);
        const eid = String(raw.id || d.id);
        const revs = revMap.get(eid) || [];
        revs.sort((a, b) => b.created_at.localeCompare(a.created_at));
        return {
          ...(raw as Omit<FinancialEntry, 'attachments' | 'revisions' | 'created_at' | 'updated_at'>),
          related_province_code: raw.related_province_code ? String(raw.related_province_code) : '',
          related_province_name: raw.related_province_name ? String(raw.related_province_name) : '',
          source_type: 'manual' as const,
          source_id: eid,
          attachments: await hydrateAttachments(raw.attachment_ids),
          revisions: revs,
          created_at: tsToIso(raw.created_at),
          updated_at: tsToIso(raw.updated_at),
        };
      })
    );

    const syntheticEntries: FinancialEntry[] = [];
    const canReadAllSales =
      isFullViewerUser(user) ||
      (getScopeRank(user.scope) >= 2 && user.unit_slug === 'butce-ve-kaynak');

    // Reflect unit sales & sale refunds item-by-item (parça parça)
    if (canReadAllSales || user.scope === 'council_chair') {
      try {
        const qSales = canReadAllSales
          ? query(collection(db, 'sales'), limit(1000))
          : query(collection(db, 'sales'), where('council_id', '==', councilId), limit(1000));
        const sSnap = await getDocs(qSales);
        for (const d of sSnap.docs) {
          const raw = d.data() as Record<string, unknown>;
          const amount = Number(raw.amount_received || 0);
          if (amount <= 0) continue;
          const sid = String(raw.id || d.id);
          const saleDate = String(raw.sale_date || tsToIso(raw.created_at).slice(0, 10)).slice(0, 10);
          const salePeriod = saleDate.slice(0, 7);
          if (salePeriod) periodSet.add(salePeriod);
          const unitName = String(raw.unit_name || 'Birim');
          const itemName = String(raw.item_name || 'Satış');
          const customerName = String(raw.customer_name || '-');
          const qty = Number(raw.quantity || 1);
          const isArchived = Number(raw.is_archived || 0) === 1;
          const archiveInfo = isArchived ? parseSaleArchiveInfo(String(raw.archive_reason || '')) : null;
          // Skip mistaken/deleted sales (not real cash flow), keep active & refunded sales transparently
          if (isArchived && archiveInfo?.kind !== 'refund') continue;

          syntheticEntries.push({
            id: `auto_sale_${sid}`,
            council_id: String(raw.council_id || councilId),
            unit_id: String(raw.unit_id || unitId),
            period_month: salePeriod,
            entry_type: 'gelir',
            source_or_place: `${unitName} — ${itemName}`,
            category: 'Birim Satışı',
            description: `Müşteri: ${customerName} · Adet: ${qty}${raw.description ? ` · ${String(raw.description)}` : ''}`,
            amount,
            entry_date: saleDate,
            related_council_id: String(raw.council_id || ''),
            related_council_name: String(raw.council_name || ''),
            related_unit_id: String(raw.unit_id || ''),
            related_unit_name: unitName,
            related_province_code: '',
            related_province_name: '',
            source_type: 'sale',
            source_id: sid,
            author_uid: String(raw.author_uid || ''),
            author_name: String(raw.author_name || 'Satış Kaydı'),
            attachment_ids: [],
            attachments: [],
            revisions: [],
            created_at: tsToIso(raw.created_at),
            updated_at: tsToIso(raw.created_at),
          });

          if (isArchived && archiveInfo?.kind === 'refund') {
            const refundDate = String(raw.archived_at || saleDate).slice(0, 10);
            const refundPeriod = refundDate.slice(0, 7);
            if (refundPeriod) periodSet.add(refundPeriod);
            syntheticEntries.push({
              id: `auto_saleref_${sid}`,
              council_id: String(raw.council_id || councilId),
              unit_id: String(raw.unit_id || unitId),
              period_month: refundPeriod,
              entry_type: 'gider',
              source_or_place: `Satış İadesi — ${itemName}`,
              category: 'Satış İadesi',
              description: `${unitName} · Müşteri: ${customerName}${archiveInfo.detail ? ` · Sebep: ${archiveInfo.detail}` : ''}`,
              amount,
              entry_date: refundDate,
              related_council_id: String(raw.council_id || ''),
              related_council_name: String(raw.council_name || ''),
              related_unit_id: String(raw.unit_id || ''),
              related_unit_name: unitName,
              related_province_code: '',
              related_province_name: '',
              source_type: 'sale_refund',
              source_id: sid,
              author_uid: String(raw.author_uid || ''),
              author_name: String(raw.archived_by_name || raw.author_name || 'İade'),
              attachment_ids: [],
              attachments: [],
              revisions: [],
              created_at: String(raw.archived_at || tsToIso(raw.created_at)),
              updated_at: String(raw.archived_at || tsToIso(raw.created_at)),
            });
          }
        }
      } catch (saleErr) {
        console.warn('Satışlar bütçe defterine yansıtılamadı:', saleErr);
      }
    }

    // Reflect province organization events & cancellations/refunds item-by-item
    if (canManageAllOrganizations(user)) {
      try {
        const peSnap = await getDocs(query(collection(db, 'province_events'), limit(1000)));
        for (const d of peSnap.docs) {
          const raw = d.data() as Record<string, unknown>;
          const fee = Number(raw.fee_amount || 0);
          if (fee <= 0) continue;
          const evId = String(raw.id || d.id);
          const evDate = String(raw.event_date || tsToIso(raw.created_at).slice(0, 10)).slice(0, 10);
          const evPeriod = evDate.slice(0, 7);
          if (evPeriod) periodSet.add(evPeriod);
          const title = String(raw.title || 'Teşkilat Etkinliği');
          const originCode = String(raw.origin_province_code || '');
          const originName = originCode ? getProvinceName(originCode) : '';
          const pCodes = Array.isArray(raw.province_codes) ? raw.province_codes.map(String) : [];
          const pNames = Array.isArray(raw.province_names) ? raw.province_names.map(String) : [];
          const primaryCode = originCode || pCodes[0] || '';
          const primaryName = originName || pNames[0] || 'Genel Merkez';
          const evStatus = String(raw.status || 'Planlandı');
          const isCanceled = Number(raw.is_archived || 0) === 1 || evStatus === 'İptal';
          const provincesSummary =
            pNames.length > 0
              ? `${pNames.slice(0, 5).join(', ')}${pNames.length > 5 ? ` +${pNames.length - 5} il` : ''}`
              : primaryName;

          syntheticEntries.push({
            id: `auto_pevt_${evId}`,
            council_id: councilId,
            unit_id: unitId,
            period_month: evPeriod,
            entry_type: 'gelir',
            source_or_place: `Teşkilat Etkinliği — ${title}`,
            category: 'Bilet / Etkinlik Geliri',
            description: `Düzenleyen: ${originName ? `${originCode} ${originName}` : 'Genel Merkez'} · İller (${pCodes.length}): ${provincesSummary}${raw.fee_notes ? ` · ${String(raw.fee_notes)}` : ''}`,
            amount: fee,
            entry_date: evDate,
            related_council_id: '',
            related_council_name: '',
            related_unit_id: '',
            related_unit_name: 'Teşkilatlar',
            related_province_code: primaryCode,
            related_province_name: primaryName,
            source_type: 'province_event',
            source_id: evId,
            author_uid: String(raw.author_uid || ''),
            author_name: String(raw.author_name || 'Teşkilat Etkinliği'),
            attachment_ids: [],
            attachments: [],
            revisions: [],
            created_at: tsToIso(raw.created_at),
            updated_at: tsToIso(raw.updated_at),
          });

          if (isCanceled) {
            const refundDate = String(raw.archived_at || evDate).slice(0, 10);
            const refundPeriod = refundDate.slice(0, 7);
            if (refundPeriod) periodSet.add(refundPeriod);
            syntheticEntries.push({
              id: `auto_pevtref_${evId}`,
              council_id: councilId,
              unit_id: unitId,
              period_month: refundPeriod,
              entry_type: 'gider',
              source_or_place: `Etkinlik İptal / İade — ${title}`,
              category: 'Etkinlik İadesi',
              description: `${originName ? `${originCode} ${originName}` : 'Genel Merkez'} · İller (${pCodes.length}): ${provincesSummary}`,
              amount: fee,
              entry_date: refundDate,
              related_council_id: '',
              related_council_name: '',
              related_unit_id: '',
              related_unit_name: 'Teşkilatlar',
              related_province_code: primaryCode,
              related_province_name: primaryName,
              source_type: 'province_event_refund',
              source_id: evId,
              author_uid: String(raw.author_uid || ''),
              author_name: String(raw.archived_by_name || raw.author_name || 'Teşkilat İade'),
              attachment_ids: [],
              attachments: [],
              revisions: [],
              created_at: String(raw.archived_at || tsToIso(raw.updated_at)),
              updated_at: String(raw.archived_at || tsToIso(raw.updated_at)),
            });
          }
        }
      } catch (peErr) {
        console.warn('Teşkilat etkinlikleri bütçe defterine yansıtılamadı:', peErr);
      }
    }

    const allEntries = [...manualEntries, ...syntheticEntries].sort(
      (a, b) => b.entry_date.localeCompare(a.entry_date) || b.created_at.localeCompare(a.created_at)
    );

    const filtered = allEntries.filter((e) => {
      if (!periodMonth || periodMonth === 'all') return true;
      if (/^\d{4}$/.test(periodMonth)) return e.period_month.startsWith(`${periodMonth}-`);
      return e.period_month === periodMonth;
    });

    return {
      entries: filtered,
      allEntries,
      periods: [...periodSet].sort((a, b) => b.localeCompare(a)),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'financial_entries');
  }
}

export async function createFinancialEntry(
  user: PortalUser,
  unit: Unit,
  councils: Council[],
  units: Unit[],
  data: {
    entry_type: 'gelir' | 'gider';
    source_or_place: string;
    category: string;
    description: string;
    amount: number;
    entry_date: string;
    related_council_id: string;
    related_unit_id: string;
    related_province_code?: string;
    attachment_ids: string[];
  }
): Promise<void> {
  const id = generateDocId('fin');
  const relCouncil = councils.find((c) => c.id === data.related_council_id);
  const relUnit = units.find((u) => u.id === data.related_unit_id);
  const relProvCode =
    data.related_province_code && PROVINCE_BY_CODE.has(data.related_province_code)
      ? data.related_province_code
      : '';
  const relProvName = relProvCode ? getProvinceName(relProvCode) : '';
  try {
    await setDoc(doc(db, 'financial_entries', id), {
      id,
      council_id: unit.council_id,
      unit_id: unit.id,
      period_month: data.entry_date.slice(0, 7) || new Date().toISOString().slice(0, 7),
      entry_type: data.entry_type,
      source_or_place: data.source_or_place.trim(),
      category: data.category.trim() || (data.entry_type === 'gelir' ? 'Gelir' : 'Gider'),
      description: data.description.trim(),
      amount: Math.max(0, Number(data.amount || 0)),
      entry_date: data.entry_date,
      related_council_id: relCouncil?.id || relUnit?.council_id || '',
      related_council_name: relCouncil?.name || relUnit?.council_name || '',
      related_unit_id: relUnit?.id || '',
      related_unit_name: relUnit?.name || '',
      related_province_code: relProvCode,
      related_province_name: relProvName,
      author_uid: user.uid,
      author_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor: user,
      actionType: data.entry_type === 'gelir' ? 'Gelir Kaydı Eklendi' : 'Gider Kaydı Eklendi',
      description: `${data.source_or_place} (${formatCurrency(data.amount)}) — ${data.description}`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'financial_entry',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `financial_entries/${id}`);
  }
}

export async function reviseFinancialEntry(
  user: PortalUser,
  entry: FinancialEntry,
  data: { source_or_place: string; category: string; description: string; amount: number; reason: string }
): Promise<void> {
  const revId = generateDocId('finrev');
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'financial_revisions', revId), {
      id: revId,
      entry_id: entry.id,
      council_id: entry.council_id,
      unit_id: entry.unit_id,
      previous_source_or_place: entry.source_or_place,
      previous_category: entry.category,
      previous_description: entry.description,
      previous_amount: Number(entry.amount),
      previous_date: entry.entry_date,
      editor_uid: user.uid,
      editor_name: user.full_name,
      reason: data.reason.trim(),
      created_at: serverTimestamp(),
    });
    batch.update(doc(db, 'financial_entries', entry.id), {
      source_or_place: data.source_or_place.trim(),
      category: data.category.trim(),
      description: data.description.trim(),
      amount: Math.max(0, Number(data.amount)),
      updated_at: serverTimestamp(),
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Mali Kayıt Revize Edildi',
      description: `${entry.source_or_place}: ${formatCurrency(entry.amount)} -> ${formatCurrency(data.amount)} | Sebep: ${data.reason}`,
      relatedEntityType: 'financial_entry',
      relatedEntityId: entry.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `financial_entries/${entry.id}`);
  }
}

// =========================================================================
// INTELLIGENCE REPORTS & CRISIS INBOX
// =========================================================================

export async function listIntelligenceReports(
  user: PortalUser,
  options: { unitId?: string; inbox?: 'crisis' }
): Promise<IntelligenceReport[]> {
  try {
    const full = isFullViewerUser(user);
    let docsMap = new Map<string, Record<string, unknown>>();

    if (options.inbox === 'crisis') {
      const q = full || user.unit_slug === 'guvenlik-ve-kriz'
        ? query(collection(db, 'intelligence_reports'), where('sent_to_crisis_unit', '==', 1), limit(500))
        : null;
      if (!q) return [];
      const snap = await getDocs(q);
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else if (full) {
      const q = options.unitId
        ? query(collection(db, 'intelligence_reports'), where('source_unit_id', '==', options.unitId), limit(500))
        : query(collection(db, 'intelligence_reports'), limit(500));
      const snap = await getDocs(q);
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else if (user.scope === 'council_chair' && user.council_id) {
      const q = query(
        collection(db, 'intelligence_reports'),
        where('council_id', '==', user.council_id),
        where('sent_to_council_chair', '==', 1),
        where('is_private_to_crisis', '==', 0),
        limit(500)
      );
      const snap = await getDocs(q);
      snap.docs
        .filter((d) => !options.unitId || d.data().source_unit_id === options.unitId)
        .forEach((d) => docsMap.set(d.id, d.data()));
    } else if (user.unit_id) {
      const q = query(
        collection(db, 'intelligence_reports'),
        where('source_unit_id', '==', options.unitId || user.unit_id),
        limit(500)
      );
      const snap = await getDocs(q);
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    }

    const list = await Promise.all(
      [...docsMap.values()].map(async (raw) => ({
        ...(raw as Omit<IntelligenceReport, 'attachments' | 'created_at'>),
        attachments: await hydrateAttachments(raw.attachment_ids),
        created_at: tsToIso(raw.created_at),
      }))
    );
    return list.sort((a, b) => b.report_date.localeCompare(a.report_date) || b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'intelligence_reports');
  }
}

export async function createIntelligenceReport(
  user: PortalUser,
  unit: Unit,
  data: {
    title: string;
    report_date: string;
    body_text: string;
    sent_to_crisis_unit: boolean;
    sent_to_council_chair: boolean;
    attachment_ids: string[];
  }
): Promise<void> {
  const id = generateDocId('intel');
  try {
    await setDoc(doc(db, 'intelligence_reports', id), {
      id,
      council_id: unit.council_id,
      source_unit_id: unit.id,
      source_unit_name: unit.name,
      title: data.title.trim(),
      report_date: data.report_date,
      body_text: data.body_text.trim(),
      sent_to_crisis_unit: data.sent_to_crisis_unit ? 1 : 0,
      sent_to_council_chair: data.sent_to_council_chair ? 1 : 0,
      is_private_to_crisis: data.sent_to_crisis_unit && !data.sent_to_council_chair ? 1 : 0,
      author_uid: user.uid,
      author_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    const dir = await getActiveDirectory();
    const notifyUids: string[] = [];
    if (data.sent_to_crisis_unit) {
      dir.filter((u) => u.unit_id === 'guvenlik-ve-kriz').forEach((u) => notifyUids.push(u.uid));
    }
    if (data.sent_to_council_chair) {
      dir
        .filter((u) => u.scope === 'council_chair' && u.council_id === unit.council_id)
        .forEach((u) => notifyUids.push(u.uid));
    }
    await sendNotifications(
      notifyUids,
      'acil',
      `Yeni İstihbarat Raporu: ${data.title}`,
      `${unit.name} tarafından istihbarat raporu iletildi.`,
      'unit'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'İstihbarat Raporu Kaydedildi',
      description: `${unit.name} — ${data.title}`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'intelligence_report',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `intelligence_reports/${id}`);
  }
}

// =========================================================================
// EMERGENCY BROADCASTS, DIRECTIVES, CORRESPONDENCE & NOTIFICATIONS
// =========================================================================

export async function publishEmergencyBroadcast(
  user: PortalUser,
  data: { title: string; body_text: string; attachment_ids: string[] }
): Promise<void> {
  const id = generateDocId('emg');
  try {
    await setDoc(doc(db, 'emergency_broadcasts', id), {
      id,
      title: data.title.trim(),
      body_text: data.body_text.trim(),
      sender_uid: user.uid,
      sender_name: user.full_name,
      sender_title: user.custom_title || user.role_title,
      status: 'aktif',
      attachment_ids: data.attachment_ids,
      read_by_uids: [],
      published_at: serverTimestamp(),
      closed_at: '',
    });

    const dir = await getActiveDirectory();
    await sendNotifications(
      dir.map((u) => u.uid),
      'acil',
      `ACİL DURUM: ${data.title}`,
      data.body_text.slice(0, 300),
      'dashboard'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Acil Durum Bildirisi Yayınlandı',
      description: `${data.title}: ${data.body_text.slice(0, 160)}`,
      relatedEntityType: 'emergency_broadcast',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `emergency_broadcasts/${id}`);
  }
}

export async function ackEmergencyBroadcast(user: PortalUser, emergencyId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'emergency_broadcasts', emergencyId), {
      read_by_uids: arrayUnion(user.uid),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `emergency_broadcasts/${emergencyId}`);
  }
}

export async function closeEmergencyBroadcast(user: PortalUser, emergencyId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'emergency_broadcasts', emergencyId), {
      status: 'sona_erdi',
      closed_at: new Date().toISOString(),
    });
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Acil Durum Sona Erdirildi',
      description: `Acil Durum Bildirisi #${emergencyId} sona erdirildi.`,
      relatedEntityType: 'emergency_broadcast',
      relatedEntityId: emergencyId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `emergency_broadcasts/${emergencyId}`);
  }
}

export async function listNotifications(user: PortalUser): Promise<PortalNotification[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'notifications'), where('user_uid', '==', user.uid), limit(500))
    );
    return snap.docs
      .map((d) => ({
        ...(d.data() as Omit<PortalNotification, 'created_at'>),
        created_at: tsToIso(d.data().created_at),
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'notifications');
  }
}

export async function markNotificationRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'notifications', id), { is_read: 1 });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notifications/${id}`);
  }
}

export async function markAllNotificationsRead(user: PortalUser): Promise<void> {
  try {
    const snap = await getDocs(
      query(collection(db, 'notifications'), where('user_uid', '==', user.uid))
    );
    const unread = snap.docs.filter((d) => Number(d.data().is_read) === 0);
    if (unread.length === 0) return;
    const batch = writeBatch(db);
    unread.slice(0, 400).forEach((d) => batch.update(d.ref, { is_read: 1 }));
    await batch.commit();
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, 'notifications');
  }
}

export async function listDirectives(user: PortalUser): Promise<DirectiveRecord[]> {
  try {
    const docsMap = new Map<string, Record<string, unknown>>();
    if (isFullViewerUser(user)) {
      const snap = await getDocs(query(collection(db, 'directives'), limit(500)));
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else {
      const queries = [query(collection(db, 'directives'), where('sender_uid', '==', user.uid), limit(250))];
      if (user.council_id) {
        queries.push(
          query(
            collection(db, 'directives'),
            where('target_type', '==', 'council'),
            where('target_council_id', '==', user.council_id),
            limit(250)
          )
        );
        if (user.scope === 'council_chair') {
          queries.push(
            query(collection(db, 'directives'), where('target_council_id', '==', user.council_id), limit(250))
          );
        }
      }
      if (user.unit_id) {
        queries.push(
          query(
            collection(db, 'directives'),
            where('target_type', '==', 'unit'),
            where('target_unit_id', '==', user.unit_id),
            limit(250)
          )
        );
      }
      const snaps = await Promise.all(queries.map((q) => getDocs(q)));
      snaps.forEach((s) => s.docs.forEach((d) => docsMap.set(d.id, d.data())));
    }

    const list = await Promise.all(
      [...docsMap.values()].map(async (raw) => ({
        ...(raw as Omit<DirectiveRecord, 'attachments' | 'created_at'>),
        attachments: await hydrateAttachments(raw.attachment_ids),
        created_at: tsToIso(raw.created_at),
      }))
    );
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'directives');
  }
}

export async function sendDirectives(
  user: PortalUser,
  councils: Council[],
  units: Unit[],
  data: {
    target_type: 'council' | 'unit';
    target_ids: string[];
    title: string;
    body_text: string;
    attachment_ids: string[];
  }
): Promise<number> {
  try {
    const dir = await getActiveDirectory();
    const notifyUids: string[] = [];
    const batch = writeBatch(db);
    const createdLabels: string[] = [];

    for (const targetId of data.target_ids) {
      const id = generateDocId('dir');
      let targetCouncilId = '';
      let targetCouncilName = '';
      let targetUnitId = '';
      let targetUnitName = '';

      if (data.target_type === 'council') {
        const c = councils.find((x) => x.id === targetId);
        targetCouncilId = targetId;
        targetCouncilName = c?.name || targetId;
        createdLabels.push(targetCouncilName);
        dir
          .filter((u) => u.council_id === targetCouncilId && (u.scope === 'council_chair' || u.scope === 'unit_head'))
          .forEach((u) => notifyUids.push(u.uid));
      } else {
        const uObj = units.find((x) => x.id === targetId);
        targetUnitId = targetId;
        targetUnitName = uObj?.name || targetId;
        targetCouncilId = uObj?.council_id || '';
        targetCouncilName = uObj?.council_name || '';
        createdLabels.push(targetUnitName);
        dir.filter((u) => u.unit_id === targetUnitId).forEach((u) => notifyUids.push(u.uid));
      }

      batch.set(doc(db, 'directives', id), {
        id,
        sender_uid: user.uid,
        sender_name: user.full_name,
        sender_title: user.custom_title || user.role_title,
        sender_unit_id: user.unit_id || '',
        sender_unit_name: user.unit_name || '',
        target_type: data.target_type,
        target_council_id: targetCouncilId,
        target_council_name: targetCouncilName,
        target_unit_id: targetUnitId,
        target_unit_name: targetUnitName,
        title: data.title.trim(),
        body_text: data.body_text.trim(),
        is_read: 0,
        read_at: '',
        read_by_name: '',
        attachment_ids: data.attachment_ids,
        created_at: serverTimestamp(),
      });
    }

    await batch.commit();

    await sendNotifications(
      notifyUids,
      'talimat',
      `Yeni Talimat: ${data.title}`,
      `${user.full_name} (${user.custom_title || user.role_title}) tarafından talimat iletildi.`,
      'directives'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Talimat Gönderildi',
      description: `${createdLabels.join(', ')} -> ${data.title}`,
      attachmentIds: data.attachment_ids,
    });

    return data.target_ids.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, 'directives');
  }
}

export async function markDirectiveRead(user: PortalUser, directiveId: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'directives', directiveId), {
      is_read: 1,
      read_at: new Date().toISOString(),
      read_by_name: user.full_name,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `directives/${directiveId}`);
  }
}

export async function listCorrespondence(user: PortalUser): Promise<CorrespondenceRecord[]> {
  try {
    const docsMap = new Map<string, Record<string, unknown>>();
    if (isFullViewerUser(user)) {
      const snap = await getDocs(query(collection(db, 'correspondence'), limit(500)));
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else {
      const queries = [
        query(collection(db, 'correspondence'), where('sender_uid', '==', user.uid), limit(250)),
      ];
      if (user.council_id) {
        queries.push(
          query(collection(db, 'correspondence'), where('recipient_council_id', '==', user.council_id), limit(250))
        );
      }
      const snaps = await Promise.all(queries.map((q) => getDocs(q)));
      snaps.forEach((s) => s.docs.forEach((d) => docsMap.set(d.id, d.data())));
    }

    const list = await Promise.all(
      [...docsMap.values()].map(async (raw) => ({
        ...(raw as Omit<CorrespondenceRecord, 'attachments' | 'created_at'>),
        attachments: await hydrateAttachments(raw.attachment_ids),
        created_at: tsToIso(raw.created_at),
      }))
    );
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'correspondence');
  }
}

export async function sendCorrespondence(
  user: PortalUser,
  councils: Council[],
  data: { recipient_council_id: string; title: string; body_text: string; attachment_ids: string[] }
): Promise<void> {
  const id = generateDocId('cor');
  const target = councils.find((c) => c.id === data.recipient_council_id);
  try {
    await setDoc(doc(db, 'correspondence', id), {
      id,
      sender_uid: user.uid,
      sender_name: user.full_name,
      sender_title: user.custom_title || user.role_title,
      sender_council_id: user.council_id || '',
      sender_council_name: user.council_name || '',
      sender_unit_id: user.unit_id || '',
      sender_unit_name: user.unit_name || '',
      recipient_council_id: data.recipient_council_id,
      recipient_council_name: target?.name || '',
      title: data.title.trim(),
      body_text: data.body_text.trim(),
      is_read: 0,
      read_at: '',
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    const dir = await getActiveDirectory();
    const targets = dir
      .filter((u) => u.council_id === data.recipient_council_id && u.scope === 'council_chair')
      .map((u) => u.uid);
    await sendNotifications(
      targets,
      'mesaj',
      `Yeni Kurul Yazışması: ${data.title}`,
      `${user.full_name} (${user.custom_title || user.role_title}) tarafından resmi yazı gönderildi.`,
      'correspondence'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Kurul Yazışması Gönderildi',
      description: `Alıcı: ${target?.name || data.recipient_council_id} — ${data.title}`,
      relatedEntityType: 'correspondence',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `correspondence/${id}`);
  }
}

export async function markCorrespondenceRead(id: string): Promise<void> {
  try {
    await updateDoc(doc(db, 'correspondence', id), {
      is_read: 1,
      read_at: new Date().toISOString(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `correspondence/${id}`);
  }
}

// =========================================================================
// TASKS & DIGITAL ARCHIVE (ZERO HARD-DELETES)
// =========================================================================

async function hydrateTaskItems(rawItems: unknown): Promise<TaskItem[]> {
  if (!Array.isArray(rawItems)) return [];
  return Promise.all(
    rawItems.map(async (entry, idx) => {
      const obj = (entry || {}) as Record<string, unknown>;
      const attIds = Array.isArray(obj.attachment_ids) ? obj.attachment_ids.map(String) : [];
      return {
        id: String(obj.id || `item_${idx + 1}`),
        text: String(obj.text || ''),
        selected: Boolean(obj.selected),
        completed: Boolean(obj.completed),
        response_text: String(obj.response_text || ''),
        attachment_ids: attIds,
        attachments: await hydrateAttachments(attIds),
      };
    })
  );
}

function serializeTaskItems(items: TaskItem[] | undefined): Array<{
  id: string;
  text: string;
  selected: boolean;
  completed: boolean;
  response_text: string;
  attachment_ids: string[];
}> {
  if (!Array.isArray(items)) return [];
  return items.slice(0, 50).map((it, idx) => ({
    id: String(it.id || `item_${idx + 1}`),
    text: String(it.text || '').trim().slice(0, 500),
    selected: Boolean(it.selected),
    completed: Boolean(it.completed),
    response_text: String(it.response_text || '').trim().slice(0, 4000),
    attachment_ids: Array.isArray(it.attachment_ids) ? it.attachment_ids.map(String).slice(0, 20) : [],
  }));
}

export async function listTasks(user: PortalUser): Promise<TaskRecord[]> {
  try {
    const docsMap = new Map<string, Record<string, unknown>>();
    if (isFullViewerUser(user)) {
      const snap = await getDocs(query(collection(db, 'tasks'), limit(500)));
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else if (isRestrictedUnitMember(user)) {
      const snap = await getDocs(
        query(collection(db, 'tasks'), where('assignee_uid', '==', user.uid), limit(250))
      );
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else {
      const queries = [
        query(collection(db, 'tasks'), where('assignee_uid', '==', user.uid), limit(250)),
        query(collection(db, 'tasks'), where('created_by_uid', '==', user.uid), limit(250)),
      ];
      if (user.scope === 'council_chair' && user.council_id) {
        queries.push(query(collection(db, 'tasks'), where('council_id', '==', user.council_id), limit(250)));
      }
      if (user.scope === 'unit_head' && user.unit_id) {
        queries.push(query(collection(db, 'tasks'), where('unit_id', '==', user.unit_id), limit(250)));
      }
      const snaps = await Promise.all(queries.map((q) => getDocs(q)));
      snaps.forEach((s) => s.docs.forEach((d) => docsMap.set(d.id, d.data())));
    }

    const list = await Promise.all(
      [...docsMap.values()].map(async (raw) => {
        const items = await hydrateTaskItems(raw.items);
        const responseAttachments = await hydrateAttachments(raw.response_attachment_ids);
        return {
          ...(raw as Omit<TaskRecord, 'attachments' | 'created_at' | 'items' | 'response_attachments'>),
          task_mode: (raw.task_mode as 'single' | 'multi') || (items.length > 0 ? 'multi' : 'single'),
          items,
          response_attachments: responseAttachments,
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'tasks');
  }
}

export async function createTask(
  user: PortalUser,
  councils: Council[],
  units: Unit[],
  assignee: DirectoryUser,
  data: {
    title: string;
    description: string;
    start_date: string;
    due_date: string;
    attachment_ids: string[];
    task_mode?: 'single' | 'multi';
    items?: Array<{ id?: string; text: string }>;
  }
): Promise<void> {
  const id = generateDocId('task');
  const cObj = councils.find((c) => c.id === assignee.council_id);
  const uObj = units.find((u) => u.id === assignee.unit_id);
  const taskMode: 'single' | 'multi' =
    data.task_mode === 'multi' && Array.isArray(data.items) && data.items.length > 0
      ? 'multi'
      : 'single';
  const serializedItems =
    taskMode === 'multi'
      ? (data.items || [])
          .map((it, idx) => ({
            id: String(it.id || `m_${idx + 1}`),
            text: String(it.text || '').trim().slice(0, 500),
            selected: false,
            completed: false,
            response_text: '',
            attachment_ids: [] as string[],
          }))
          .filter((it) => it.text.length > 0)
          .slice(0, 50)
      : [];

  try {
    await setDoc(doc(db, 'tasks', id), {
      id,
      title: data.title.trim(),
      description: data.description.trim(),
      task_mode: taskMode,
      items: serializedItems,
      assignee_uid: assignee.uid,
      assignee_name: assignee.full_name,
      assignee_title: assignee.custom_title || assignee.role_title,
      council_id: assignee.council_id || '',
      council_name: cObj?.name || '',
      unit_id: assignee.unit_id || '',
      unit_name: uObj?.name || '',
      start_date: data.start_date,
      due_date: data.due_date,
      status: 'Yeni',
      response_text: '',
      response_attachment_ids: [],
      has_response: 0,
      submitted_at: '',
      submitted_by_uid: '',
      submitted_by_name: '',
      created_by_uid: user.uid,
      created_by_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    await sendNotifications(
      [assignee.uid],
      'gorev',
      `Yeni Görev Atandı: ${data.title}`,
      `${taskMode === 'multi' ? `${serializedItems.length} maddelik çoklu görev · ` : ''}Atayan: ${user.full_name} · Son Teslim: ${data.due_date}`,
      'tasks'
    );

    await recordHighCouncilLog({
      actor: user,
      actionType: taskMode === 'multi' ? 'Çoklu Görev Atandı' : 'Görev Atandı',
      description: `${assignee.full_name} -> ${data.title}${taskMode === 'multi' ? ` (${serializedItems.length} madde)` : ''} (Son tarih: ${data.due_date})`,
      relatedEntityType: 'task',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tasks/${id}`);
  }
}

export async function updateTaskStatus(
  user: PortalUser,
  taskId: string,
  status: TaskRecord['status']
): Promise<void> {
  try {
    await updateDoc(doc(db, 'tasks', taskId), { status });
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Görev Durumu Güncellendi',
      description: `Görev #${taskId} -> ${status}`,
      relatedEntityType: 'task',
      relatedEntityId: taskId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tasks/${taskId}`);
  }
}

export async function submitTaskResponse(
  user: PortalUser,
  task: TaskRecord,
  payload: {
    statusAfter: TaskRecord['status'];
    summaryNote: string;
    items: TaskItem[];
    attachmentIds: string[];
  }
): Promise<void> {
  const respId = generateDocId('tresp');
  const submittedAt = new Date().toISOString();
  const serializedItems = serializeTaskItems(payload.items);
  const combinedAttachmentIds = Array.from(
    new Set([
      ...payload.attachmentIds,
      ...serializedItems.flatMap((it) => it.attachment_ids),
    ])
  ).slice(0, 30);

  try {
    await updateDoc(doc(db, 'tasks', task.id), {
      status: payload.statusAfter,
      items: serializedItems,
      response_text: payload.summaryNote.trim().slice(0, 6000),
      response_attachment_ids: payload.attachmentIds.slice(0, 30),
      has_response: 1,
      submitted_at: submittedAt,
      submitted_by_uid: user.uid,
      submitted_by_name: user.full_name,
    });

    await setDoc(doc(db, 'task_responses', respId), {
      id: respId,
      task_id: task.id,
      task_title: task.title,
      task_mode: task.task_mode || (serializedItems.length > 0 ? 'multi' : 'single'),
      responder_uid: user.uid,
      responder_name: user.full_name,
      responder_title: user.custom_title || user.role_title,
      task_creator_uid: task.created_by_uid,
      task_creator_name: task.created_by_name,
      council_id: task.council_id || '',
      council_name: task.council_name || '',
      unit_id: task.unit_id || '',
      unit_name: task.unit_name || '',
      status_after: payload.statusAfter,
      summary_note: payload.summaryNote.trim().slice(0, 6000),
      items: serializedItems,
      attachment_ids: combinedAttachmentIds,
      submitted_at: submittedAt,
      created_at: serverTimestamp(),
    });

    if (task.created_by_uid && task.created_by_uid !== user.uid) {
      await sendNotifications(
        [task.created_by_uid],
        'gorev_cevabi',
        `Görev Cevabı Gönderildi: ${task.title}`,
        `Yanıtlayan: ${user.full_name} · Durum: ${payload.statusAfter}`,
        'task_responses'
      );
    }

    const completedCount = serializedItems.filter((it) => it.completed).length;
    await recordHighCouncilLog({
      actor: user,
      actionType: 'Görev Cevabı Gönderildi',
      description: `${task.title} — Durum: ${payload.statusAfter}${
        serializedItems.length > 0 ? ` (${completedCount}/${serializedItems.length} madde tamamlandı)` : ''
      }`,
      relatedEntityType: 'task_response',
      relatedEntityId: respId,
      attachmentIds: combinedAttachmentIds,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `task_responses/${respId}`);
  }
}

export async function listTaskResponses(user: PortalUser): Promise<TaskResponseRecord[]> {
  try {
    const docsMap = new Map<string, Record<string, unknown>>();
    if (isFullViewerUser(user)) {
      const snap = await getDocs(query(collection(db, 'task_responses'), limit(500)));
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else if (isRestrictedUnitMember(user)) {
      const snap = await getDocs(
        query(collection(db, 'task_responses'), where('responder_uid', '==', user.uid), limit(250))
      );
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else {
      const queries = [
        query(collection(db, 'task_responses'), where('responder_uid', '==', user.uid), limit(250)),
        query(collection(db, 'task_responses'), where('task_creator_uid', '==', user.uid), limit(250)),
      ];
      if (user.scope === 'council_chair' && user.council_id) {
        queries.push(
          query(collection(db, 'task_responses'), where('council_id', '==', user.council_id), limit(250))
        );
      }
      if (user.scope === 'unit_head' && user.unit_id) {
        queries.push(
          query(collection(db, 'task_responses'), where('unit_id', '==', user.unit_id), limit(250))
        );
      }
      const snaps = await Promise.all(queries.map((q) => getDocs(q)));
      snaps.forEach((s) => s.docs.forEach((d) => docsMap.set(d.id, d.data())));
    }

    const list = await Promise.all(
      [...docsMap.values()].map(async (raw) => {
        const items = await hydrateTaskItems(raw.items);
        const attachments = await hydrateAttachments(raw.attachment_ids);
        return {
          ...(raw as Omit<TaskResponseRecord, 'attachments' | 'created_at' | 'items'>),
          items,
          attachments,
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return list.sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'task_responses');
  }
}

export async function listArchiveDocuments(user: PortalUser): Promise<ArchiveDocument[]> {
  try {
    const docsMap = new Map<string, Record<string, unknown>>();
    if (isFullViewerUser(user)) {
      const snap = await getDocs(query(collection(db, 'archive_documents'), limit(500)));
      snap.docs.forEach((d) => docsMap.set(d.id, d.data()));
    } else {
      const queries = [
        query(collection(db, 'archive_documents'), where('visibility', '==', 'all'), limit(250)),
        query(collection(db, 'archive_documents'), where('uploader_uid', '==', user.uid), limit(250)),
      ];
      if (user.council_id) {
        queries.push(
          query(
            collection(db, 'archive_documents'),
            where('visibility', '==', 'council'),
            where('council_id', '==', user.council_id),
            limit(250)
          )
        );
      }
      if (user.unit_id) {
        queries.push(
          query(
            collection(db, 'archive_documents'),
            where('visibility', '==', 'unit'),
            where('unit_id', '==', user.unit_id),
            limit(250)
          )
        );
      }
      const snaps = await Promise.all(queries.map((q) => getDocs(q)));
      snaps.forEach((s) => s.docs.forEach((d) => docsMap.set(d.id, d.data())));
    }

    const list = await Promise.all(
      [...docsMap.values()].map(async (raw) => ({
        ...(raw as Omit<ArchiveDocument, 'attachments' | 'created_at'>),
        attachments: await hydrateAttachments(raw.attachment_ids),
        created_at: tsToIso(raw.created_at),
      }))
    );
    return list.sort((a, b) => b.doc_date.localeCompare(a.doc_date) || b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'archive_documents');
  }
}

export async function createArchiveDocument(
  user: PortalUser,
  data: {
    title: string;
    category: string;
    description: string;
    doc_date: string;
    visibility: 'all' | 'council' | 'unit' | 'executive';
    attachment_ids: string[];
  }
): Promise<void> {
  const id = generateDocId('arch');
  try {
    await setDoc(doc(db, 'archive_documents', id), {
      id,
      title: data.title.trim(),
      category: data.category,
      description: data.description.trim(),
      doc_date: data.doc_date,
      council_id: user.council_id || '',
      council_name: user.council_name || '',
      unit_id: user.unit_id || '',
      unit_name: user.unit_name || '',
      visibility: data.visibility,
      is_archived: 0,
      archived_by_name: '',
      archived_at: '',
      archive_reason: '',
      uploader_uid: user.uid,
      uploader_name: user.full_name,
      attachment_ids: data.attachment_ids,
      created_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Arşiv Belgesi Eklendi',
      description: `${data.category} — ${data.title}`,
      relatedEntityType: 'archive_document',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `archive_documents/${id}`);
  }
}

export async function softDeleteArchiveDocument(
  user: PortalUser,
  docItem: ArchiveDocument,
  reason: string
): Promise<void> {
  try {
    const nowIso = new Date().toISOString();
    await updateDoc(doc(db, 'archive_documents', docItem.id), {
      is_archived: 1,
      archived_by_name: user.full_name,
      archived_at: nowIso,
      archive_reason: reason.trim(),
    });

    await recordHighCouncilLog({
      actor: user,
      actionType: 'Arşiv Belgesi Silindi İşaretlendi',
      description: `${docItem.title} (${docItem.category}) — ${user.full_name} tarafından silindi olarak işaretlendi. Sebep: ${reason || '-'}`,
      relatedEntityType: 'archive_document',
      relatedEntityId: docItem.id,
      attachmentIds: docItem.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `archive_documents/${docItem.id}`);
  }
}

// =========================================================================
// ADMIN PANEL (INVITES, USERS, COUNCILS, UNITS, ROLES, JSON BACKUP)
// =========================================================================

export async function listUsers(): Promise<PortalUser[]> {
  try {
    const snap = await getDocs(collection(db, 'users'));
    return snap.docs
      .map((d) => mapPortalUser(d.data() as Record<string, unknown>))
      .sort((a, b) => a.is_archived - b.is_archived || a.full_name.localeCompare(b.full_name, 'tr'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'users');
  }
}

export async function listInvites(): Promise<UserInvite[]> {
  try {
    const snap = await getDocs(collection(db, 'invites'));
    return snap.docs
      .map((d) => ({
        ...(d.data() as Omit<UserInvite, 'created_at'>),
        created_at: tsToIso(d.data().created_at),
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'invites');
  }
}

const BUILTIN_UNIT_MEMBER_ROLE: RoleDefinition = {
  id: 'unit_member',
  role_key: 'unit_member',
  title: 'Birim Üyesi',
  scope: 'unit_member',
  council_id: '',
  unit_id: '',
  permissions: [],
  is_system: 1,
};

export async function createUserInvite(
  actor: PortalUser,
  roles: RoleDefinition[],
  councils: Council[],
  units: Unit[],
  data: {
    email: string;
    username: string;
    full_name: string;
    role_key: string;
    council_id: string;
    unit_id: string;
    custom_title: string;
    seniority?: '' | 'kidemli' | 'kidemsiz';
    extra_unit_audit?: boolean;
  }
): Promise<void> {
  const cleanEmail = data.email.trim().toLowerCase();
  const cleanUser = data.username.trim().toLowerCase().replace(/[^a-z0-9_\-.]/g, '_');
  const cleanName = data.full_name.trim();
  if (!cleanEmail.includes('@') || cleanUser.length < 2 || cleanName.length < 2) {
    throw new Error('Geçerli bir Google e-postası, en az 2 karakterli kullanıcı adı ve ad soyad zorunludur.');
  }

  const roleDef =
    roles.find((r) => r.role_key === data.role_key) ||
    (data.role_key === 'unit_member' ? BUILTIN_UNIT_MEMBER_ROLE : undefined);
  if (!roleDef) {
    throw new Error('Geçersiz rol seçimi.');
  }

  const unitId = data.unit_id || roleDef.unit_id || '';
  const unitObj = units.find((u) => u.id === unitId);
  const councilId = data.council_id || unitObj?.council_id || roleDef.council_id || '';
  const councilObj = councils.find((c) => c.id === councilId);

  if (roleDef.scope === 'unit_member' && !unitId) {
    throw new Error('Birim Üyesi rolü için bağlı birim seçilmelidir.');
  }

  const basePermissions = [...(roleDef.permissions || [])];
  if (
    (roleDef.scope === 'unit_member' || roleDef.scope === 'custom') &&
    data.extra_unit_audit &&
    !basePermissions.includes(UNIT_AUDIT_VIEW_PERMISSION)
  ) {
    basePermissions.push(UNIT_AUDIT_VIEW_PERMISSION);
  }

  const invKey = emailToInviteKey(cleanEmail);
  try {
    await setDoc(doc(db, 'invites', invKey), {
      id: invKey,
      email: cleanEmail,
      username: cleanUser,
      full_name: cleanName,
      role_key: roleDef.role_key,
      role_title: roleDef.title,
      scope: roleDef.scope,
      council_id: councilId,
      council_name: councilObj?.name || unitObj?.council_name || '',
      unit_id: unitId,
      unit_name: unitObj?.name || '',
      unit_slug: unitObj?.slug || '',
      custom_title: data.custom_title.trim() || roleDef.title,
      permissions: basePermissions,
      seniority: data.seniority || '',
      is_active: 1,
      consumed_uid: '',
      created_by_uid: actor.uid,
      created_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor,
      actionType: 'Yeni Yetkili Daveti Oluşturuldu',
      description: `${cleanName} (${cleanEmail}) — Rol: ${data.custom_title || roleDef.title}${
        data.extra_unit_audit ? ' [Ekstra İzin: Birim Denetim Görünümü]' : ''
      }`,
      councilName: councilObj?.name || 'Üst Yönetim',
      unitName: unitObj?.name || 'Merkez',
      relatedEntityType: 'invite',
      relatedEntityId: invKey,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `invites/${invKey}`);
  }
}

export async function toggleInviteActive(actor: PortalUser, invite: UserInvite): Promise<void> {
  const nextActive = invite.is_active ? 0 : 1;
  try {
    await updateDoc(doc(db, 'invites', invite.id), { is_active: nextActive });
    await recordHighCouncilLog({
      actor,
      actionType: nextActive ? 'Yetkili Daveti Aktifleştirildi' : 'Yetkili Daveti Pasifleştirildi',
      description: `${invite.full_name} (${invite.email}) daveti ${nextActive ? 'aktifleştirildi' : 'pasifleştirildi'}.`,
      relatedEntityType: 'invite',
      relatedEntityId: invite.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `invites/${invite.id}`);
  }
}

export async function updateUserAccount(
  actor: PortalUser,
  target: PortalUser,
  roles: RoleDefinition[],
  councils: Council[],
  units: Unit[],
  patch: {
    role_key?: string;
    council_id?: string;
    unit_id?: string;
    custom_title?: string;
    is_active?: number;
    is_archived?: number;
    extra_unit_audit?: boolean;
  }
): Promise<void> {
  const nextRoleDef = patch.role_key
    ? roles.find((r) => r.role_key === patch.role_key) ||
      (patch.role_key === 'unit_member' ? BUILTIN_UNIT_MEMBER_ROLE : undefined)
    : undefined;
  const nextUnitId = patch.unit_id !== undefined ? patch.unit_id : nextRoleDef ? nextRoleDef.unit_id : target.unit_id;
  const unitObj = units.find((u) => u.id === nextUnitId);
  const nextCouncilId =
    patch.council_id !== undefined
      ? patch.council_id
      : unitObj?.council_id || (nextRoleDef ? nextRoleDef.council_id : target.council_id);
  const councilObj = councils.find((c) => c.id === nextCouncilId);

  const nextActive = patch.is_active !== undefined ? Number(Boolean(patch.is_active)) : target.is_active;
  const nextArchived = patch.is_archived !== undefined ? Number(Boolean(patch.is_archived)) : target.is_archived;

  if (target.uid === actor.uid && (!nextActive || nextArchived)) {
    throw new Error('Kendi aktif yönetici hesabınızı pasifleştiremezsiniz.');
  }

  const nextTitle = nextRoleDef ? nextRoleDef.title : target.role_title;
  const nextScope = nextRoleDef ? nextRoleDef.scope : target.scope;
  const nextCustomTitle = patch.custom_title !== undefined ? patch.custom_title.trim() : target.custom_title;

  let nextPermissions = nextRoleDef
    ? [...(nextRoleDef.permissions || [])]
    : [...(target.permissions || [])];
  if (patch.extra_unit_audit !== undefined) {
    nextPermissions = nextPermissions.filter((p) => p !== UNIT_AUDIT_VIEW_PERMISSION);
    if (patch.extra_unit_audit) {
      nextPermissions.push(UNIT_AUDIT_VIEW_PERMISSION);
    }
  } else if (
    (nextScope === 'unit_member' || nextScope === 'custom') &&
    Array.isArray(target.permissions) &&
    target.permissions.includes(UNIT_AUDIT_VIEW_PERMISSION) &&
    !nextPermissions.includes(UNIT_AUDIT_VIEW_PERMISSION)
  ) {
    nextPermissions.push(UNIT_AUDIT_VIEW_PERMISSION);
  }

  try {
    const batch = writeBatch(db);
    batch.update(doc(db, 'users', target.uid), {
      role_key: nextRoleDef ? nextRoleDef.role_key : target.role_key,
      role_title: nextTitle,
      scope: nextScope,
      council_id: nextCouncilId || '',
      council_name: councilObj?.name || unitObj?.council_name || '',
      unit_id: nextUnitId || '',
      unit_name: unitObj?.name || '',
      unit_slug: unitObj?.slug || '',
      custom_title: nextCustomTitle || nextTitle,
      permissions: nextPermissions,
      is_active: nextActive,
      is_archived: nextArchived,
    });
    batch.update(doc(db, 'directory', target.uid), {
      role_title: nextTitle,
      scope: nextScope,
      council_id: nextCouncilId || '',
      unit_id: nextUnitId || '',
      custom_title: nextCustomTitle || nextTitle,
      is_active: nextActive,
      is_archived: nextArchived,
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor,
      actionType: nextArchived ? 'Kullanıcı Arşivlendi (Silindi İşareti)' : 'Kullanıcı Yetki/Durum Güncelleme',
      description: `${target.full_name} (@${target.username}) güncellendi. Rol: ${nextCustomTitle || nextTitle} | Ekstra Birim Denetim İzni: ${
        nextPermissions.includes(UNIT_AUDIT_VIEW_PERMISSION) ? 'Açık' : 'Kapalı'
      } | Aktif: ${nextActive ? 'Evet' : 'Hayır'}, Arşiv: ${nextArchived ? 'Evet' : 'Hayır'}`,
      relatedEntityType: 'user',
      relatedEntityId: target.uid,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `users/${target.uid}`);
  }
}

export async function createCouncil(
  actor: PortalUser,
  data: { name: string; chair_role_title: string; description: string }
): Promise<void> {
  const cleanName = data.name.trim();
  const slug = slugifyTr(cleanName);
  if (!slug || cleanName.length < 3) throw new Error('Kurul adı en az 3 karakter olmalıdır.');
  const chairTitle = data.chair_role_title.trim() || `${cleanName} Başkanı`;
  const roleId = `chair_${slug}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'councils', slug), {
      id: slug,
      slug,
      name: cleanName,
      chair_role_title: chairTitle,
      description: data.description.trim(),
      is_active: 1,
      created_at: serverTimestamp(),
    });
    batch.set(doc(db, 'role_definitions', roleId), {
      id: roleId,
      role_key: `chair:${slug}`,
      title: chairTitle,
      scope: 'council_chair',
      council_id: slug,
      unit_id: '',
      permissions: ['council_manage', 'correspondence', 'directives', 'tasks'],
      is_system: 0,
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor,
      actionType: 'Yeni Kurul Eklendi',
      description: `${cleanName} kurulu ve başkanlık rolü oluşturuldu.`,
      relatedEntityType: 'council',
      relatedEntityId: slug,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `councils/${slug}`);
  }
}

export async function createUnit(
  actor: PortalUser,
  councils: Council[],
  data: { council_id: string; name: string; head_role_title: string; panel_type: string; description: string }
): Promise<void> {
  const cleanName = data.name.trim();
  const slug = slugifyTr(cleanName);
  const cObj = councils.find((c) => c.id === data.council_id);
  if (!cObj || !slug || cleanName.length < 3) {
    throw new Error('Kurul seçimi ve en az 3 karakterlik birim adı zorunludur.');
  }
  const headTitle = data.head_role_title.trim() || `${cleanName} Birim Başkanı`;
  const roleId = `unit_${slug}`;
  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'units', slug), {
      id: slug,
      council_id: cObj.id,
      council_name: cObj.name,
      slug,
      name: cleanName,
      head_role_title: headTitle,
      panel_type: data.panel_type || 'advisory',
      description: data.description.trim(),
      is_active: 1,
      created_at: serverTimestamp(),
    });
    batch.set(doc(db, 'role_definitions', roleId), {
      id: roleId,
      role_key: `unit:${slug}`,
      title: headTitle,
      scope: 'unit_head',
      council_id: cObj.id,
      unit_id: slug,
      permissions: ['unit_manage', 'correspondence_to_chair'],
      is_system: 0,
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor,
      actionType: 'Yeni Birim Eklendi',
      description: `${cleanName} birimi (${cObj.name}) oluşturuldu.`,
      relatedEntityType: 'unit',
      relatedEntityId: slug,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `units/${slug}`);
  }
}

export async function createRoleDef(
  actor: PortalUser,
  data: { title: string; scope: RoleScope }
): Promise<void> {
  const cleanTitle = data.title.trim();
  if (cleanTitle.length < 2) throw new Error('Rol unvanı zorunludur.');
  const id = generateDocId('role');
  try {
    await setDoc(doc(db, 'role_definitions', id), {
      id,
      role_key: `custom_${id}`,
      title: cleanTitle,
      scope: data.scope || 'unit_head',
      council_id: '',
      unit_id: '',
      permissions: [],
      is_system: 0,
    });
    await recordHighCouncilLog({
      actor,
      actionType: 'Yeni Rol Tanımlandı',
      description: `Yeni rol eklendi: ${cleanTitle}`,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `role_definitions/${id}`);
  }
}

export async function getAdminOverview(): Promise<{
  stats: {
    totalUsers: number;
    activeUsers: number;
    pendingInvites: number;
    totalCouncils: number;
    totalUnits: number;
    totalDevelopments: number;
    totalSales: number;
    totalReports: number;
    totalTasks: number;
    totalArchiveDocs: number;
  };
  securityEvents: SecurityEventRecord[];
}> {
  try {
    const [uSnap, invSnap, cSnap, unSnap, dSnap, sSnap, aSnap, tSnap, arSnap, secSnap] = await Promise.all([
      getDocs(collection(db, 'users')),
      getDocs(collection(db, 'invites')),
      getDocs(collection(db, 'councils')),
      getDocs(collection(db, 'units')),
      getDocs(collection(db, 'developments')),
      getDocs(collection(db, 'sales')),
      getDocs(collection(db, 'audit_reports')),
      getDocs(collection(db, 'tasks')),
      getDocs(collection(db, 'archive_documents')),
      getDocs(query(collection(db, 'security_events'), limit(150))),
    ]);

    const usersList = uSnap.docs.map((d) => d.data());
    const pendingInvites = invSnap.docs.filter(
      (d) => Number(d.data().is_active) === 1 && !d.data().consumed_uid
    ).length;

    const securityEvents = secSnap.docs
      .map((d) => ({
        ...(d.data() as Omit<SecurityEventRecord, 'created_at'>),
        created_at: tsToIso(d.data().created_at),
      }))
      .sort((a, b) => b.created_at.localeCompare(a.created_at));

    return {
      stats: {
        totalUsers: usersList.filter((u) => Number(u.is_archived) === 0).length,
        activeUsers: usersList.filter((u) => Number(u.is_active) === 1 && Number(u.is_archived) === 0).length,
        pendingInvites,
        totalCouncils: cSnap.docs.filter((c) => Number(c.data().is_active) === 1).length,
        totalUnits: unSnap.docs.filter((u) => Number(u.data().is_active) === 1).length,
        totalDevelopments: dSnap.size,
        totalSales: sSnap.docs.filter((s) => Number(s.data().is_archived || 0) === 0).length,
        totalReports: aSnap.size,
        totalTasks: tSnap.size,
        totalArchiveDocs: arSnap.docs.filter((a) => Number(a.data().is_archived) === 0).length,
      },
      securityEvents,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'admin_overview');
  }
}

export async function downloadFullJsonBackup(actor: PortalUser): Promise<void> {
  const archive = await collectClientArchiveData({ periodMonth: 'all', includeSystemLogs: true });
  const [usersSnap, invitesSnap, rosterSnap, examSnap] = await Promise.all([
    getDocs(collection(db, 'users')),
    getDocs(collection(db, 'invites')),
    actor.scope === 'top_executive' ? getDocs(collection(db, 'roster_members')) : Promise.resolve(null),
    isHighAdminUser(actor) ? getDocs(collection(db, 'exam_results')) : Promise.resolve(null),
  ]);

  const payload = {
    exportedAt: new Date().toISOString(),
    exportedBy: `${actor.full_name} (${actor.email})`,
    ...archive,
    users: usersSnap.docs.map((d) => d.data()),
    invites: invitesSnap.docs.map((d) => d.data()),
    rosterMembers: rosterSnap ? rosterSnap.docs.map((d) => d.data()) : [],
    examResults: examSnap ? examSnap.docs.map((d) => d.data()) : [],
  };

  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-');
  link.href = url;
  link.download = `TheWitchesPortal_Tam_Yedek_${stamp}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  await recordHighCouncilLog({
    actor,
    actionType: 'Sistem Yedeği Alındı',
    description: `${actor.full_name} tam veritabanı yedeğini JSON olarak indirdi.`,
  });
}

// =========================================================================
// SYSTEM MOVEMENTS & HIGH COUNCIL ARCHIVE + PDF / ZIP EXPORT
// =========================================================================

export async function listSystemMovements(periodMonth?: string): Promise<{
  logs: HighCouncilLog[];
  securityEvents: SecurityEventRecord[];
  availableMonths: string[];
}> {
  try {
    const [lSnap, sSnap] = await Promise.all([
      getDocs(query(collection(db, 'high_council_logs'), limit(800))),
      getDocs(query(collection(db, 'security_events'), limit(300))),
    ]);

    const monthSet = new Set<string>([new Date().toISOString().slice(0, 7)]);
    const allLogs: HighCouncilLog[] = await Promise.all(
      lSnap.docs.map(async (d) => {
        const raw = d.data();
        const evDate = String(raw.event_date || '');
        if (evDate.length >= 7) monthSet.add(evDate.slice(0, 7));
        return {
          ...(raw as Omit<HighCouncilLog, 'attachments' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );

    const securityEvents: SecurityEventRecord[] = sSnap.docs.map((d) => ({
      ...(d.data() as Omit<SecurityEventRecord, 'created_at'>),
      created_at: tsToIso(d.data().created_at),
    }));

    allLogs.sort((a, b) => b.created_at.localeCompare(a.created_at));
    securityEvents.sort((a, b) => b.created_at.localeCompare(a.created_at));

    const filteredLogs = periodMonth
      ? allLogs.filter((l) => l.event_date.startsWith(periodMonth))
      : allLogs;
    const filteredSec = periodMonth
      ? securityEvents.filter((s) => s.created_at.startsWith(periodMonth))
      : securityEvents;

    return {
      logs: filteredLogs,
      securityEvents: filteredSec,
      availableMonths: [...monthSet].sort((a, b) => b.localeCompare(a)),
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'high_council_logs');
  }
}

export interface ArchiveUnitStatSummary {
  id: string;
  council_id: string;
  name: string;
  slug: string;
  head_role_title: string;
  counts: { total: number; developments: number; sales: number; reports: number; files: number };
}

export interface ArchiveCouncilStatSummary {
  id: string;
  name: string;
  slug: string;
  chair_role_title: string;
  description: string;
  counts: { total: number; developments: number; sales: number; reports: number; files: number };
  units: ArchiveUnitStatSummary[];
}

export interface CollectedArchiveData {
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

export async function collectClientArchiveData(options: {
  periodMonth: string;
  councilId?: string | null;
  unitId?: string | null;
  includeSystemLogs?: boolean;
}): Promise<
  CollectedArchiveData & {
    councilStats: ArchiveCouncilStatSummary[];
    availableMonths: string[];
  }
> {
  try {
    const periodMonth = options.periodMonth?.trim() || 'all';
    const isAllMonths = periodMonth === 'all';
    const tagged = <T,>(col: string, p: Promise<T>): Promise<T> =>
      p.catch((err) => {
        throw { __hcCol: col, __hcErr: err };
      });
    const [
      { councils, units },
      devSnap,
      repSnap,
      minSnap,
      dirSnap,
      corSnap,
      saleSnap,
      finSnap,
      invSnap,
      goalSnap,
      stratSnap,
      intelSnap,
      emSnap,
      taskSnap,
      archSnap,
      fileSnap,
      logSnap,
    ] = await Promise.all([
      tagged('councils/units/roles/directory', fetchStructure()),
      tagged('developments', getDocs(collection(db, 'developments'))),
      tagged('audit_reports', getDocs(collection(db, 'audit_reports'))),
      tagged('audit_minutes', getDocs(collection(db, 'audit_minutes'))),
      tagged('directives', getDocs(collection(db, 'directives'))),
      tagged('correspondence', getDocs(collection(db, 'correspondence'))),
      tagged('sales', getDocs(collection(db, 'sales'))),
      tagged('financial_entries', getDocs(collection(db, 'financial_entries'))),
      tagged('inventory_items', getDocs(collection(db, 'inventory_items'))),
      tagged('marketing_goals', getDocs(collection(db, 'marketing_goals'))),
      tagged('marketing_strategies', getDocs(collection(db, 'marketing_strategies'))),
      tagged('intelligence_reports', getDocs(collection(db, 'intelligence_reports'))),
      tagged('emergency_broadcasts', getDocs(collection(db, 'emergency_broadcasts'))),
      tagged('tasks', getDocs(collection(db, 'tasks'))),
      tagged('archive_documents', getDocs(collection(db, 'archive_documents'))),
      tagged(
        'files',
        getDocs(
          query(
            collection(db, 'files'),
            where('visibility', 'in', ['all', 'council', 'unit', 'executive', 'high_council_room'])
          )
        )
      ),
      options.includeSystemLogs
        ? tagged('high_council_logs', getDocs(collection(db, 'high_council_logs')))
        : Promise.resolve(null),
    ]);

    const unitById = new Map(units.map((u) => [u.id, u]));
    const councilById = new Map(councils.map((c) => [c.id, c]));

    const monthSet = new Set<string>([new Date().toISOString().slice(0, 7)]);
    const trackMonth = (dateStr: unknown) => {
      const s = String(dateStr || '');
      if (s.length >= 7 && /^\d{4}-\d{2}/.test(s)) monthSet.add(s.slice(0, 7));
    };

    const rawFileMap = new Map<string, FileAttachment>();
    fileSnap.docs.forEach((d) => {
      const f = mapFileAttachment(d.data() as Record<string, unknown>);
      f.council_name = f.council_id ? councilById.get(f.council_id)?.name : undefined;
      f.unit_name = f.unit_id ? unitById.get(f.unit_id)?.name : undefined;
      rawFileMap.set(f.id, f);
    });

    const mapDocWithAttachments = (raw: Record<string, unknown>): Record<string, unknown> => {
      const attIds = Array.isArray(raw.attachment_ids) ? raw.attachment_ids.map(String) : [];
      const atts = attIds.map((id) => rawFileMap.get(id)).filter(Boolean) as FileAttachment[];
      return {
        ...raw,
        created_at: tsToIso(raw.created_at),
        updated_at: raw.updated_at ? tsToIso(raw.updated_at) : undefined,
        published_at: raw.published_at ? tsToIso(raw.published_at) : undefined,
        attachments: atts,
      };
    };

    const allDevs = devSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allSales = saleSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allReports = repSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allMinutes = minSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allDirectives = dirSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allCorrespondence = corSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allFin = finSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allInv = invSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allGoals = goalSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allStrats = stratSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allIntel = intelSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allEmg = emSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allTasks = taskSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    const allArch = archSnap.docs.map((d) => mapDocWithAttachments(d.data()));
    // Exclude roster/exam/private_note/private_assistant files from general HighCouncil operational archive
    const allOperationalFiles = [...rawFileMap.values()].filter(
      (f) =>
        f.visibility !== 'roster' &&
        f.visibility !== 'exam' &&
        f.visibility !== 'private_note' &&
        f.visibility !== 'private_assistant'
    );

    allDevs.forEach((x) => trackMonth((x as Record<string, unknown>).event_date));
    allSales.forEach((x) => trackMonth((x as Record<string, unknown>).sale_date));
    allReports.forEach((x) => trackMonth((x as Record<string, unknown>).report_date));
    allFin.forEach((x) => trackMonth((x as Record<string, unknown>).period_month));
    allArch.forEach((x) => trackMonth((x as Record<string, unknown>).doc_date));

    const matchMonth = (rec: Record<string, unknown>, primaryField: string) => {
      if (isAllMonths) return true;
      const pv = String(rec[primaryField] || '');
      const ca = String(rec.created_at || '');
      return pv.startsWith(periodMonth) || ca.startsWith(periodMonth);
    };

    const councilStats: ArchiveCouncilStatSummary[] = councils.map((c) => {
      const cUnits = units
        .filter((u) => u.council_id === c.id)
        .map((u) => {
          const dCount = allDevs.filter((x) => x.unit_id === u.id && matchMonth(x, 'event_date')).length;
          const sCount = allSales.filter(
            (x) =>
              x.unit_id === u.id &&
              Number(x.is_archived || 0) === 0 &&
              matchMonth(x, 'sale_date')
          ).length;
          const rCount =
            allReports.filter((x) => x.unit_id === u.id && matchMonth(x, 'report_date')).length +
            allMinutes.filter((x) => x.unit_id === u.id && matchMonth(x, 'minute_date')).length +
            allIntel.filter((x) => x.source_unit_id === u.id && matchMonth(x, 'report_date')).length;
          const fCount = allOperationalFiles.filter(
            (f) => f.unit_id === u.id && (isAllMonths || f.created_at.startsWith(periodMonth))
          ).length;
          const extraCount =
            allFin.filter((x) => (x.unit_id === u.id || x.related_unit_id === u.id) && matchMonth(x, 'period_month')).length +
            allInv.filter((x) => x.unit_id === u.id && matchMonth(x, 'entry_date')).length +
            allArch.filter((x) => x.unit_id === u.id && matchMonth(x, 'doc_date')).length;
          return {
            id: u.id,
            council_id: c.id,
            name: u.name,
            slug: u.slug,
            head_role_title: u.head_role_title,
            counts: {
              total: dCount + sCount + rCount + fCount + extraCount,
              developments: dCount,
              sales: sCount,
              reports: rCount,
              files: fCount,
            },
          };
        });

      const devC = cUnits.reduce((a, b) => a + b.counts.developments, 0);
      const salC = cUnits.reduce((a, b) => a + b.counts.sales, 0);
      const repC = cUnits.reduce((a, b) => a + b.counts.reports, 0);
      const filC = cUnits.reduce((a, b) => a + b.counts.files, 0);
      const totC = cUnits.reduce((a, b) => a + b.counts.total, 0);

      return {
        id: c.id,
        name: c.name,
        slug: c.slug,
        chair_role_title: c.chair_role_title,
        description: c.description,
        counts: { total: totC, developments: devC, sales: salC, reports: repC, files: filC },
        units: cUnits,
      };
    });

    const selectedUnit = options.unitId ? unitById.get(options.unitId) || null : null;
    const effectiveCouncilId = selectedUnit ? selectedUnit.council_id : options.councilId || null;
    const selectedCouncil = effectiveCouncilId ? councilById.get(effectiveCouncilId) || null : null;

    const scopeLabel = selectedUnit
      ? `${selectedUnit.council_name || selectedCouncil?.name || ''} / ${selectedUnit.name}`
      : selectedCouncil
        ? selectedCouncil.name
        : 'Tüm Kurullar ve Birimler (Toplu)';

    const inScope = (rec: Record<string, unknown>, unitKey = 'unit_id', councilKey = 'council_id') => {
      if (selectedUnit) return rec[unitKey] === selectedUnit.id;
      if (effectiveCouncilId) return rec[councilKey] === effectiveCouncilId;
      return true;
    };

    const developments = allDevs.filter((x) => matchMonth(x, 'event_date') && inScope(x));
    const sales = allSales.filter((x) => matchMonth(x, 'sale_date') && inScope(x));
    const auditReports = allReports.filter((x) => matchMonth(x, 'report_date') && inScope(x));
    const auditMinutes = allMinutes.filter((x) => matchMonth(x, 'minute_date') && inScope(x));
    const financialEntries = allFin.filter((x) => {
      if (!matchMonth(x, 'period_month')) return false;
      if (selectedUnit) {
        if (selectedUnit.slug === 'butce-ve-kaynak') return true;
        return x.related_unit_id === selectedUnit.id || x.unit_id === selectedUnit.id;
      }
      if (effectiveCouncilId) {
        return x.related_council_id === effectiveCouncilId || x.council_id === effectiveCouncilId;
      }
      return true;
    });
    const inventoryItems = allInv.filter((x) => matchMonth(x, 'entry_date') && inScope(x));
    const marketingGoals = allGoals.filter((x) => matchMonth(x, 'period_month') && inScope(x));
    const marketingStrategies = allStrats.filter((x) => matchMonth(x, 'campaign_date') && inScope(x));
    const intelligenceReports = allIntel.filter((x) =>
      matchMonth(x, 'report_date') && inScope(x, 'source_unit_id', 'council_id')
    );
    const emergencies = allEmg.filter((x) => {
      if (!matchMonth(x, 'published_at')) return false;
      if (selectedUnit) return selectedUnit.slug === 'guvenlik-ve-kriz';
      if (effectiveCouncilId) return effectiveCouncilId === 'koruma-ve-istihbarat';
      return true;
    });
    const directives = allDirectives.filter((x) => {
      if (!matchMonth(x, 'created_at')) return false;
      if (selectedUnit) return x.target_unit_id === selectedUnit.id || x.sender_unit_id === selectedUnit.id;
      if (effectiveCouncilId) return x.target_council_id === effectiveCouncilId;
      return true;
    });
    const correspondence = allCorrespondence.filter((x) => {
      if (!matchMonth(x, 'created_at')) return false;
      if (selectedUnit) return x.sender_unit_id === selectedUnit.id;
      if (effectiveCouncilId) {
        return x.recipient_council_id === effectiveCouncilId || x.sender_council_id === effectiveCouncilId;
      }
      return true;
    });
    const tasks = allTasks.filter((x) => matchMonth(x, 'start_date') && inScope(x));
    const archiveDocuments = allArch.filter((x) => matchMonth(x, 'doc_date') && inScope(x));

    const referencedFileIds = new Set<string>();
    const allSets = [
      developments,
      sales,
      auditReports,
      auditMinutes,
      financialEntries,
      inventoryItems,
      marketingStrategies,
      intelligenceReports,
      emergencies,
      directives,
      correspondence,
      tasks,
      archiveDocuments,
    ];
    for (const group of allSets) {
      for (const item of group) {
        const ids = (item as Record<string, unknown>).attachment_ids;
        if (Array.isArray(ids)) ids.forEach((fid) => referencedFileIds.add(String(fid)));
      }
    }

    const files = allOperationalFiles
      .filter((f) => {
        if (referencedFileIds.has(f.id)) return true;
        if (!isAllMonths && !f.created_at.startsWith(periodMonth)) return false;
        if (selectedUnit) return f.unit_id === selectedUnit.id;
        if (effectiveCouncilId) return f.council_id === effectiveCouncilId;
        return true;
      })
      .map((f) => ({ ...f })) as Array<Record<string, unknown>>;

    const logs = logSnap
      ? logSnap.docs
          .map((d) => ({ ...d.data(), created_at: tsToIso(d.data().created_at) }) as Record<string, unknown>)
          .filter((l) => isAllMonths || String(l.event_date || '').startsWith(periodMonth))
          .sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || '')))
      : [];

    const title = isAllMonths
      ? `Tüm Dönemler Yüksek Konsey Arşivi — ${scopeLabel}`
      : `${periodMonth} Yüksek Konsey Kayıtları — ${scopeLabel}`;

    return {
      periodMonth,
      scopeLabel,
      councilId: effectiveCouncilId,
      unitId: selectedUnit?.id || null,
      title,
      developments,
      auditReports,
      auditMinutes,
      directives,
      correspondence,
      sales,
      financialEntries,
      inventoryItems,
      marketingGoals,
      marketingStrategies,
      intelligenceReports,
      emergencies,
      tasks,
      archiveDocuments,
      logs,
      files,
      councilStats,
      availableMonths: [...monthSet].sort((a, b) => b.localeCompare(a)),
    };
  } catch (err) {
    if (err && typeof err === 'object' && '__hcCol' in err && '__hcErr' in err) {
      const wrapped = err as { __hcCol: string; __hcErr: unknown };
      handleFirestoreError(wrapped.__hcErr, OperationType.LIST, wrapped.__hcCol);
    }
    handleFirestoreError(err, OperationType.LIST, 'high_council_archive');
  }
}

export async function exportArchiveBundle(
  actor: PortalUser,
  format: 'pdf' | 'zip',
  options: {
    periodMonth: string;
    councilId?: string | null;
    unitId?: string | null;
    includeSystemLogs?: boolean;
    label: string;
  }
): Promise<void> {
  const collected = await collectClientArchiveData({
    periodMonth: options.periodMonth,
    councilId: options.councilId,
    unitId: options.unitId,
    includeSystemLogs: options.includeSystemLogs,
  });

  const attachmentsB64: Record<string, { original_name: string; base64: string }> = {};
  if (format === 'zip') {
    const fileItems = collected.files.slice(0, 60);
    await Promise.all(
      fileItems.map(async (f) => {
        const fid = String(f.id || '');
        if (!fid) return;
        try {
          const { meta, base64 } = await fetchFileBase64(fid);
          attachmentsB64[fid] = { original_name: meta.original_name, base64 };
        } catch {
          // Skip unavailable attachment in ZIP bundle
        }
      })
    );
  }

  const idToken = await getFreshIdToken();
  const safeLabel = options.label.replace(/[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g, '_');
  const fileSlug = `${collected.periodMonth}_${safeLabel}`;

  const res = await fetch(`/api/export/${format}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({
      archiveData: {
        periodMonth: collected.periodMonth,
        scopeLabel: collected.scopeLabel,
        councilId: collected.councilId,
        unitId: collected.unitId,
        title: collected.title,
        developments: collected.developments,
        auditReports: collected.auditReports,
        auditMinutes: collected.auditMinutes,
        directives: collected.directives,
        correspondence: collected.correspondence,
        sales: collected.sales,
        financialEntries: collected.financialEntries,
        inventoryItems: collected.inventoryItems,
        marketingGoals: collected.marketingGoals,
        marketingStrategies: collected.marketingStrategies,
        intelligenceReports: collected.intelligenceReports,
        emergencies: collected.emergencies,
        tasks: collected.tasks,
        archiveDocuments: collected.archiveDocuments,
        logs: collected.logs,
        files: collected.files,
      },
      attachmentsB64,
      fileSlug,
    }),
  });

  if (!res.ok) {
    let msg = 'Dışa aktarma başarısız oldu.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Yuksek_Konsey_${safeLabel}_${collected.periodMonth}.${format}`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  await recordHighCouncilLog({
    actor,
    actionType: format === 'pdf' ? 'Arşiv PDF İndirildi' : 'Arşiv ZIP İndirildi',
    description: `${actor.full_name} "${collected.scopeLabel}" (${collected.periodMonth}) kayıtlarını ${format.toUpperCase()} olarak indirdi.`,
  });
}

function safeDownloadSlug(raw: string): string {
  return String(raw || 'kayit')
    .replace(/[^a-zA-Z0-9ğüşıöçĞÜŞİÖÇ_-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .slice(0, 40) || 'kayit';
}

function isPdfAttachmentMeta(att: { mime_type?: string; original_name?: string }): boolean {
  const mime = String(att.mime_type || '').toLowerCase();
  const name = String(att.original_name || '').toLowerCase();
  return mime === 'application/pdf' || name.endsWith('.pdf');
}

function isImageAttachmentMeta(att: { mime_type?: string; original_name?: string }): boolean {
  const mime = String(att.mime_type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  const name = String(att.original_name || '').toLowerCase();
  return /\.(png|jpe?g|webp|gif|bmp|avif|svg)$/.test(name);
}

async function convertImageBase64ToPngBase64(
  base64: string,
  mimeType: string
): Promise<{ base64: string; mime_type: string } | null> {
  return new Promise((resolve) => {
    try {
      const bytes = base64ToUint8Array(base64);
      const blob = new Blob([bytes.buffer as ArrayBuffer], {
        type: mimeType || 'image/webp',
      });
      const url = URL.createObjectURL(blob);
      const img = new Image();
      img.onload = () => {
        try {
          const maxDim = 2200;
          let w = img.naturalWidth || img.width || 1;
          let h = img.naturalHeight || img.height || 1;
          if (w > maxDim || h > maxDim) {
            const ratio = Math.min(maxDim / w, maxDim / h);
            w = Math.max(1, Math.round(w * ratio));
            h = Math.max(1, Math.round(h * ratio));
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            URL.revokeObjectURL(url);
            resolve(null);
            return;
          }
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, w, h);
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.9);
          URL.revokeObjectURL(url);
          const comma = dataUrl.indexOf(',');
          resolve({
            base64: comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl,
            mime_type: 'image/jpeg',
          });
        } catch {
          URL.revokeObjectURL(url);
          resolve(null);
        }
      };
      img.onerror = () => {
        URL.revokeObjectURL(url);
        resolve(null);
      };
      img.src = url;
    } catch {
      resolve(null);
    }
  });
}

async function hydrateSaleAttachmentsForExport(
  attachments: FileAttachment[] | undefined,
  budget: { remainingBytes: number }
): Promise<
  Array<{
    id: string;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    data_base64?: string;
  }>
> {
  if (!Array.isArray(attachments) || attachments.length === 0) return [];
  const results: Array<{
    id: string;
    original_name: string;
    mime_type: string;
    size_bytes: number;
    data_base64?: string;
  }> = [];

  for (const att of attachments) {
    const baseEntry = {
      id: att.id,
      original_name: att.original_name || 'ek_dosya',
      mime_type: att.mime_type || 'application/octet-stream',
      size_bytes: Number(att.size_bytes || 0),
    };
    const isImg = isImageAttachmentMeta(att);
    const isPdf = isPdfAttachmentMeta(att);
    if ((!isImg && !isPdf) || !att.id || budget.remainingBytes <= 0) {
      results.push(baseEntry);
      continue;
    }

    try {
      const { meta, base64 } = await fetchFileBase64(att.id);
      let finalMime = meta.mime_type || baseEntry.mime_type;
      let finalB64 = base64;

      if (isImg) {
        const lowerMime = finalMime.toLowerCase();
        const isNativePdfKit =
          lowerMime === 'image/png' || lowerMime === 'image/jpeg' || lowerMime === 'image/jpg';
        if (!isNativePdfKit) {
          const converted = await convertImageBase64ToPngBase64(base64, finalMime);
          if (converted) {
            finalB64 = converted.base64;
            finalMime = converted.mime_type;
          }
        }
      }

      const approxBytes = Math.ceil((finalB64.length * 3) / 4);
      if (approxBytes <= budget.remainingBytes && approxBytes <= 18 * 1024 * 1024) {
        budget.remainingBytes -= approxBytes;
        results.push({
          ...baseEntry,
          original_name: meta.original_name || baseEntry.original_name,
          mime_type: finalMime,
          size_bytes: Number(meta.size_bytes || baseEntry.size_bytes),
          data_base64: finalB64,
        });
      } else {
        results.push(baseEntry);
      }
    } catch {
      results.push(baseEntry);
    }
  }

  return results;
}

export async function exportSingleSalePdf(
  actor: PortalUser,
  sale: Partial<SaleRecord>
): Promise<void> {
  const idToken = await getFreshIdToken();
  const budget = { remainingBytes: 30 * 1024 * 1024 };
  const hydratedAttachments = await hydrateSaleAttachmentsForExport(sale.attachments, budget);

  const payload = {
    id: sale.id || '',
    council_id: sale.council_id || '',
    council_name: sale.council_name || '',
    unit_id: sale.unit_id || '',
    unit_name: sale.unit_name || '',
    inventory_id: sale.inventory_id || '',
    item_name: sale.item_name || '',
    quantity: Number(sale.quantity ?? 1),
    customer_name: sale.customer_name || '',
    customer_info: sale.customer_info || '',
    listed_price: Number(sale.listed_price ?? sale.amount_received ?? 0),
    amount_received: Number(sale.amount_received ?? 0),
    sale_date: sale.sale_date || '',
    appointment_date: sale.appointment_date || '',
    appointment_time: sale.appointment_time || '',
    description: sale.description || '',
    product_type: sale.product_type || 'hizmet',
    ship_due_date: sale.ship_due_date || '',
    shipping_status: sale.shipping_status || '',
    is_shipped: Number(sale.is_shipped ?? 0),
    shipped_at: sale.shipped_at || '',
    tracking_number: sale.tracking_number || '',
    is_completed: Number(sale.is_completed ?? 0),
    completed_at: sale.completed_at || '',
    completed_by_name: sale.completed_by_name || '',
    author_uid: sale.author_uid || '',
    author_name: sale.author_name || '',
    attachments: hydratedAttachments,
    is_archived: Number(sale.is_archived ?? 0),
    archived_by_name: sale.archived_by_name || '',
    archived_at: sale.archived_at || '',
    archive_reason: sale.archive_reason || '',
    created_at: sale.created_at || '',
  };

  const res = await fetch('/api/export/sale-pdf', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ sale: payload }),
  });

  if (!res.ok) {
    let msg = 'Satış belgesi indirilemedi.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `Satis_Belgesi_${safeDownloadSlug(payload.sale_date || 'tarihsiz')}_${safeDownloadSlug(payload.customer_name || 'musteri')}_${safeDownloadSlug(payload.item_name || 'satis')}.pdf`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  await recordHighCouncilLog({
    actor,
    actionType: 'Satış Belgesi PDF İndirildi',
    description: `${actor.full_name}, "${payload.unit_name || '-'}" birimine ait "${payload.item_name || 'Satış'}" (${payload.customer_name || '-'}) satış belgesini PDF olarak indirdi.`,
    relatedEntityType: 'sale',
    relatedEntityId: payload.id || undefined,
  });
}

export async function exportSalesZip(
  actor: PortalUser,
  sales: Array<Partial<SaleRecord>>,
  scopeLabel: string
): Promise<void> {
  if (!sales.length) throw new Error('İndirilecek satış kaydı bulunmamaktadır.');
  const idToken = await getFreshIdToken();
  const budget = { remainingBytes: 28 * 1024 * 1024 };
  const payloadSales = [];
  for (const sale of sales.slice(0, 500)) {
    const hydratedAttachments = await hydrateSaleAttachmentsForExport(sale.attachments, budget);
    payloadSales.push({
      id: sale.id || '',
      council_id: sale.council_id || '',
      council_name: sale.council_name || '',
      unit_id: sale.unit_id || '',
      unit_name: sale.unit_name || '',
      inventory_id: sale.inventory_id || '',
      item_name: sale.item_name || '',
      quantity: Number(sale.quantity ?? 1),
      customer_name: sale.customer_name || '',
      customer_info: sale.customer_info || '',
      listed_price: Number(sale.listed_price ?? sale.amount_received ?? 0),
      amount_received: Number(sale.amount_received ?? 0),
      sale_date: sale.sale_date || '',
      appointment_date: sale.appointment_date || '',
      appointment_time: sale.appointment_time || '',
      description: sale.description || '',
      product_type: sale.product_type || 'hizmet',
      ship_due_date: sale.ship_due_date || '',
      shipping_status: sale.shipping_status || '',
      is_shipped: Number(sale.is_shipped ?? 0),
      shipped_at: sale.shipped_at || '',
      tracking_number: sale.tracking_number || '',
      is_completed: Number(sale.is_completed ?? 0),
      completed_at: sale.completed_at || '',
      completed_by_name: sale.completed_by_name || '',
      author_uid: sale.author_uid || '',
      author_name: sale.author_name || '',
      attachments: hydratedAttachments,
      is_archived: Number(sale.is_archived ?? 0),
      archived_by_name: sale.archived_by_name || '',
      archived_at: sale.archived_at || '',
      archive_reason: sale.archive_reason || '',
      created_at: sale.created_at || '',
    });
  }

  const res = await fetch('/api/export/sales-zip', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ sales: payloadSales, scopeLabel }),
  });

  if (!res.ok) {
    let msg = 'Satış belgeleri ZIP arşivi indirilemedi.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new Error(msg);
  }

  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${safeDownloadSlug(scopeLabel)}_Satis_Belgeleri.zip`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10000);

  await recordHighCouncilLog({
    actor,
    actionType: 'Satış Belgeleri ZIP İndirildi',
    description: `${actor.full_name}, "${scopeLabel}" kapsamındaki ${payloadSales.length} satış kaydını ayrı PDF belgeleri (ZIP) olarak indirdi.`,
  });
}

// =========================================================================
// MODULE 1: YÖNETİM KADROSU (STRICTLY TOP EXECUTIVE ONLY)
// =========================================================================

export async function listRosterMembers(): Promise<RosterMember[]> {
  try {
    const snap = await getDocs(collection(db, 'roster_members'));
    return snap.docs
      .map((d) => ({
        ...(d.data() as Omit<RosterMember, 'created_at' | 'updated_at'>),
        created_at: tsToIso(d.data().created_at),
        updated_at: tsToIso(d.data().updated_at),
      }))
      .sort((a, b) => a.is_archived - b.is_archived || a.full_name.localeCompare(b.full_name, 'tr'));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'roster_members');
  }
}

export async function createRosterMember(
  actor: PortalUser,
  councils: Council[],
  units: Unit[],
  data: {
    linked_uid?: string;
    role_category: RosterCategory;
    council_id?: string;
    unit_id?: string;
    full_name: string;
    title: string;
    seniority?: '' | 'kidemli' | 'kidemsiz';
    birth_date?: string;
    phone?: string;
    email?: string;
    photo_file_id?: string;
    notes?: string;
  }
): Promise<void> {
  const id = generateDocId('ros');
  const unitObj = data.unit_id ? units.find((u) => u.id === data.unit_id) : undefined;
  const resolvedCouncilId = data.council_id || unitObj?.council_id || '';
  const councilObj = resolvedCouncilId ? councils.find((c) => c.id === resolvedCouncilId) : undefined;

  try {
    await setDoc(doc(db, 'roster_members', id), {
      id,
      linked_uid: data.linked_uid || '',
      role_category: data.role_category,
      council_id: resolvedCouncilId,
      council_name: councilObj?.name || unitObj?.council_name || '',
      unit_id: unitObj?.id || data.unit_id || '',
      unit_name: unitObj?.name || '',
      full_name: data.full_name.trim(),
      title: data.title.trim(),
      seniority: data.role_category === 'unit_member' ? data.seniority || 'kidemsiz' : data.seniority || '',
      birth_date: (data.birth_date || '').trim(),
      phone: (data.phone || '').trim(),
      email: (data.email || '').trim().toLowerCase(),
      photo_file_id: data.photo_file_id || '',
      notes: (data.notes || '').trim(),
      is_archived: 0,
      archived_by_name: '',
      archived_at: '',
      archive_reason: '',
      created_by_uid: actor.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor,
      actionType: 'Yönetim Kadrosu Eklendi',
      description: `${data.full_name} — ${data.title} (${unitObj?.name || councilObj?.name || 'Üst Yönetim'}) kadroya eklendi.`,
      relatedEntityType: 'roster_member',
      relatedEntityId: id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `roster_members/${id}`);
  }
}

export async function updateRosterMember(
  actor: PortalUser,
  member: RosterMember,
  councils: Council[],
  units: Unit[],
  patch: {
    role_category?: RosterCategory;
    council_id?: string;
    unit_id?: string;
    full_name?: string;
    title?: string;
    seniority?: '' | 'kidemli' | 'kidemsiz';
    birth_date?: string;
    phone?: string;
    email?: string;
    photo_file_id?: string;
    notes?: string;
  }
): Promise<void> {
  const unitId = patch.unit_id !== undefined ? patch.unit_id : member.unit_id;
  const unitObj = unitId ? units.find((u) => u.id === unitId) : undefined;
  const councilId =
    patch.council_id !== undefined ? patch.council_id : unitObj?.council_id || member.council_id;
  const councilObj = councilId ? councils.find((c) => c.id === councilId) : undefined;

  try {
    await updateDoc(doc(db, 'roster_members', member.id), {
      role_category: patch.role_category ?? member.role_category,
      council_id: councilId,
      council_name: councilObj?.name || unitObj?.council_name || '',
      unit_id: unitId,
      unit_name: unitObj?.name || '',
      full_name: (patch.full_name ?? member.full_name).trim(),
      title: (patch.title ?? member.title).trim(),
      seniority: patch.seniority !== undefined ? patch.seniority : member.seniority,
      birth_date: (patch.birth_date ?? member.birth_date).trim(),
      phone: (patch.phone ?? member.phone).trim(),
      email: (patch.email ?? member.email).trim().toLowerCase(),
      photo_file_id: patch.photo_file_id !== undefined ? patch.photo_file_id : member.photo_file_id,
      notes: (patch.notes ?? member.notes).trim(),
      updated_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor,
      actionType: 'Yönetim Kadrosu Güncellendi',
      description: `${patch.full_name || member.full_name} yetkili bilgileri güncellendi.`,
      relatedEntityType: 'roster_member',
      relatedEntityId: member.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `roster_members/${member.id}`);
  }
}

export async function softArchiveRosterMember(
  actor: PortalUser,
  member: RosterMember,
  reason: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'roster_members', member.id), {
      is_archived: 1,
      archived_by_name: actor.full_name,
      archived_at: new Date().toISOString(),
      archive_reason: reason.trim(),
      updated_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor,
      actionType: 'Kadro Kaydı Silindi İşaretlendi',
      description: `${member.full_name} (${member.title}) yönetim kadrosundan arşivlendi. Sebep: ${reason || '-'}`,
      relatedEntityType: 'roster_member',
      relatedEntityId: member.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `roster_members/${member.id}`);
  }
}

export async function syncRosterFromUsersAndInvites(
  actor: PortalUser,
  councils: Council[],
  units: Unit[]
): Promise<number> {
  const [usersList, invitesList, existingRoster] = await Promise.all([
    listUsers(),
    listInvites(),
    listRosterMembers(),
  ]);

  const byLinkedUid = new Map<string, RosterMember>();
  const byEmail = new Map<string, RosterMember>();
  for (const m of existingRoster) {
    if (m.linked_uid) byLinkedUid.set(m.linked_uid, m);
    if (m.email) byEmail.set(m.email.toLowerCase(), m);
  }

  let synced = 0;
  const mapScopeToCategory = (scope: RoleScope, customTitle: string): RosterCategory => {
    if (scope === 'top_executive') return 'top_executive';
    if (scope === 'high_council') return 'high_council';
    if (scope === 'council_chair') return 'council_chair';
    if (scope === 'unit_head') return 'unit_head';
    return customTitle.toLowerCase().includes('üye') ? 'unit_member' : 'unit_member';
  };

  for (const u of usersList) {
    if (u.is_archived) continue;
    const cat = mapScopeToCategory(u.scope, u.custom_title || u.role_title);
    const matched = byLinkedUid.get(u.uid) || (u.email ? byEmail.get(u.email.toLowerCase()) : undefined);
    const uObj = u.unit_id ? units.find((x) => x.id === u.unit_id) : undefined;
    const cObj = u.council_id ? councils.find((x) => x.id === u.council_id) : undefined;

    if (!matched) {
      await createRosterMember(actor, councils, units, {
        linked_uid: u.uid,
        role_category: cat,
        council_id: u.council_id || uObj?.council_id || '',
        unit_id: u.unit_id || '',
        full_name: u.full_name,
        title: u.custom_title || u.role_title,
        email: u.email,
      });
      synced++;
    } else if (
      matched.role_category !== cat ||
      matched.council_id !== (u.council_id || uObj?.council_id || '') ||
      matched.unit_id !== (u.unit_id || '') ||
      matched.title !== (u.custom_title || u.role_title)
    ) {
      await updateRosterMember(actor, matched, councils, units, {
        role_category: cat,
        council_id: cObj?.id || uObj?.council_id || '',
        unit_id: uObj?.id || '',
        title: u.custom_title || u.role_title,
        full_name: matched.full_name || u.full_name,
        email: matched.email || u.email,
      });
      synced++;
    }
  }

  for (const inv of invitesList) {
    if (!inv.is_active || inv.consumed_uid) continue;
    if (byEmail.has(inv.email.toLowerCase())) continue;
    const cat = mapScopeToCategory(inv.scope, inv.custom_title || inv.role_title);
    await createRosterMember(actor, councils, units, {
      role_category: cat,
      council_id: inv.council_id,
      unit_id: inv.unit_id,
      full_name: inv.full_name,
      title: inv.custom_title || inv.role_title,
      seniority: inv.seniority || '',
      email: inv.email,
    });
    synced++;
  }

  return synced;
}

// =========================================================================
// MODULE 2: SINAV SONUÇLARI (TOP EXECUTIVE + YÜKSEK İDARE KURULU)
// =========================================================================

export async function listExamResults(): Promise<ExamResult[]> {
  try {
    const snap = await getDocs(collection(db, 'exam_results'));
    const items = await Promise.all(
      snap.docs.map(async (d) => {
        const raw = d.data();
        return {
          ...(raw as Omit<ExamResult, 'attachments' | 'created_at'>),
          attachments: await hydrateAttachments(raw.attachment_ids),
          created_at: tsToIso(raw.created_at),
        };
      })
    );
    return items.sort((a, b) => a.is_archived - b.is_archived || b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'exam_results');
  }
}

export async function createExamResult(
  actor: PortalUser,
  councils: Council[],
  units: Unit[],
  data: {
    exam_name: ExamName;
    candidate_first_name: string;
    candidate_last_name: string;
    candidate_phone: string;
    candidate_birth_date: string;
    target_council_id: string;
    target_unit_id: string;
    session1_correct: number;
    session1_wrong: number;
    session2_correct: number;
    session2_wrong: number;
    notes: string;
    attachment_ids: string[];
    source_app?: string;
    external_id?: string;
    exam_status?: ExamResult['exam_status'];
    exam_date?: string;
    promoted_to_roster?: number;
  }
): Promise<string> {
  const id = generateDocId('exam');
  const unitObj = data.target_unit_id ? units.find((u) => u.id === data.target_unit_id) : undefined;
  const resolvedCouncilId = data.target_council_id || unitObj?.council_id || '';
  const councilObj = resolvedCouncilId ? councils.find((c) => c.id === resolvedCouncilId) : undefined;

  try {
    await setDoc(doc(db, 'exam_results', id), {
      id,
      exam_name: data.exam_name,
      candidate_first_name: data.candidate_first_name.trim(),
      candidate_last_name: data.candidate_last_name.trim(),
      candidate_phone: data.candidate_phone.trim(),
      candidate_birth_date: data.candidate_birth_date.trim(),
      target_council_id: resolvedCouncilId,
      target_council_name: councilObj?.name || unitObj?.council_name || '',
      target_unit_id: unitObj?.id || data.target_unit_id || '',
      target_unit_name: unitObj?.name || '',
      session1_correct: Math.max(0, Number(data.session1_correct || 0)),
      session1_wrong: Math.max(0, Number(data.session1_wrong || 0)),
      session2_correct: Math.max(0, Number(data.session2_correct || 0)),
      session2_wrong: Math.max(0, Number(data.session2_wrong || 0)),
      notes: data.notes.trim(),
      attachment_ids: data.attachment_ids,
      author_uid: actor.uid,
      author_name: actor.full_name,
      is_archived: 0,
      archived_by_name: '',
      archived_at: '',
      archive_reason: '',
      source_app: (data.source_app || '').trim().slice(0, 100),
      external_id: (data.external_id || '').trim().slice(0, 128),
      exam_status: data.exam_status || '',
      exam_date: (data.exam_date || '').trim().slice(0, 30),
      promoted_to_roster: data.promoted_to_roster ? 1 : 0,
      created_at: serverTimestamp(),
    });

    await recordHighCouncilLog({
      actor,
      actionType: 'Sınav Sonucu Eklendi',
      description: `${data.exam_name} — Aday: ${data.candidate_first_name} ${data.candidate_last_name} (1.Oturum: ${data.session1_correct}D/${data.session1_wrong}Y, 2.Oturum: ${data.session2_correct}D/${data.session2_wrong}Y)`,
      relatedEntityType: 'exam_result',
      relatedEntityId: id,
      attachmentIds: data.attachment_ids,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `exam_results/${id}`);
  }
}

export async function softArchiveExamResult(
  actor: PortalUser,
  exam: ExamResult,
  reason: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'exam_results', exam.id), {
      is_archived: 1,
      archived_by_name: actor.full_name,
      archived_at: new Date().toISOString(),
      archive_reason: reason.trim(),
    });

    await recordHighCouncilLog({
      actor,
      actionType: 'Sınav Sonucu Silindi İşaretlendi',
      description: `${exam.exam_name} (${exam.candidate_first_name} ${exam.candidate_last_name}) silindi işaretlendi. Sebep: ${reason || '-'}`,
      relatedEntityType: 'exam_result',
      relatedEntityId: exam.id,
      attachmentIds: exam.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_results/${exam.id}`);
  }
}

// =========================================================================
// MODULE 3: GÖREV HAVUZU (BİRİM BAZLI HAVUZ & SIRALI ALT YETKİLİ ATAMA)
// =========================================================================

export async function listTaskPool(user: PortalUser): Promise<TaskPoolItem[]> {
  if (!canUserManageTaskPool(user)) return [];
  try {
    const qPool = isFullViewerUser(user)
      ? query(collection(db, 'task_pool'), limit(1000))
      : user.scope === 'council_chair' && user.council_id
        ? query(collection(db, 'task_pool'), where('council_id', '==', user.council_id), limit(1000))
        : user.scope === 'unit_head' && user.unit_id
          ? query(collection(db, 'task_pool'), where('unit_id', '==', user.unit_id), limit(1000))
          : null;
    if (!qPool) return [];

    const snap = await getDocs(qPool);
    const items: TaskPoolItem[] = snap.docs.map((d) => {
      const raw = d.data();
      return {
        ...(raw as Omit<TaskPoolItem, 'created_at' | 'updated_at'>),
        created_at: tsToIso(raw.created_at),
        updated_at: tsToIso(raw.updated_at),
      };
    });
    return items.sort(
      (a, b) =>
        Number(a.sort_order || 0) - Number(b.sort_order || 0) ||
        a.created_at.localeCompare(b.created_at)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'task_pool');
  }
}

export async function createTaskPoolItems(
  actor: PortalUser,
  unit: Unit,
  items: Array<{ title: string; description?: string; priority?: TaskPoolPriority }>,
  baseOrder = 1
): Promise<number> {
  const cleaned = items
    .map((it) => ({
      title: String(it.title || '').trim().slice(0, 200),
      description: String(it.description || '').trim().slice(0, 3000),
      priority: (it.priority || 'Normal') as TaskPoolPriority,
    }))
    .filter((it) => it.title.length > 0);

  if (cleaned.length === 0) {
    throw new Error('Havuza eklemek için en az bir görev maddesi yazmalısınız.');
  }

  try {
    const batch = writeBatch(db);
    cleaned.forEach((it, idx) => {
      const id = generateDocId('tpool');
      batch.set(doc(db, 'task_pool', id), {
        id,
        council_id: unit.council_id,
        council_name: unit.council_name || '',
        unit_id: unit.id,
        unit_name: unit.name,
        title: it.title,
        description: it.description,
        priority: it.priority,
        sort_order: baseOrder + idx,
        status: 'havuzda',
        assigned_count: 0,
        last_assigned_at: '',
        last_assigned_to_name: '',
        last_task_id: '',
        created_by_uid: actor.uid,
        created_by_name: actor.full_name,
        created_by_title: actor.custom_title || actor.role_title,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    });
    await batch.commit();

    await recordHighCouncilLog({
      actor,
      actionType: 'Görev Havuzuna Madde Eklendi',
      description: `${unit.name} görev havuzuna ${cleaned.length} adet görev maddesi eklendi.`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'task_pool',
      relatedEntityId: unit.id,
    });
    return cleaned.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `task_pool/${unit.id}`);
  }
}

export async function updateTaskPoolItemStatus(
  actor: PortalUser,
  item: TaskPoolItem,
  status: TaskPoolStatus
): Promise<void> {
  try {
    await updateDoc(doc(db, 'task_pool', item.id), {
      status,
      updated_at: serverTimestamp(),
    });
    await recordHighCouncilLog({
      actor,
      actionType: status === 'arsivlendi' ? 'Görev Havuzu Maddesi Arşivlendi' : 'Görev Havuzu Maddesi Güncellendi',
      description: `${item.unit_name} — "${item.title}" durumu: ${status}`,
      councilName: item.council_name,
      unitName: item.unit_name,
      relatedEntityType: 'task_pool',
      relatedEntityId: item.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `task_pool/${item.id}`);
  }
}

export async function assignFromTaskPool(
  actor: PortalUser,
  councils: Council[],
  units: Unit[],
  unit: Unit,
  selectedPoolItems: TaskPoolItem[],
  assignee: DirectoryUser,
  options: {
    title: string;
    description: string;
    start_date: string;
    due_date: string;
    attachment_ids: string[];
  }
): Promise<string> {
  if (selectedPoolItems.length === 0) {
    throw new Error('Lütfen havuzdan sırayla en az bir görev maddesi seçin.');
  }
  const actorRank = getScopeRank(actor.scope);
  const targetRank = getScopeRank(assignee.scope);
  if (actorRank < 2 || targetRank >= actorRank) {
    throw new Error('Yalnızca sizden alt yetkideki yetkili veya birim üyelerine görev atayabilirsiniz.');
  }
  if (actor.scope === 'council_chair' && assignee.council_id !== actor.council_id) {
    throw new Error('Kurul Başkanı olarak yalnızca kendi kurulunuzdaki alt yetkililere görev atayabilirsiniz.');
  }
  if (actor.scope === 'unit_head' && assignee.unit_id !== actor.unit_id) {
    throw new Error('Birim Başkanı olarak yalnızca kendi biriminizdeki üyelere görev atayabilirsiniz.');
  }

  const taskId = generateDocId('task');
  const nowIso = new Date().toISOString();
  const cObj = councils.find((c) => c.id === (assignee.council_id || unit.council_id));
  const uObj = units.find((u) => u.id === (assignee.unit_id || unit.id));

  const serializedItems = selectedPoolItems.slice(0, 50).map((it, idx) => ({
    id: `m_${idx + 1}`,
    text: `${it.title}${it.description ? ` — ${it.description}` : ''}`.slice(0, 500),
    selected: false,
    completed: false,
    response_text: '',
    attachment_ids: [] as string[],
  }));

  const resolvedTitle =
    options.title.trim() ||
    (selectedPoolItems.length === 1
      ? selectedPoolItems[0].title
      : `${unit.name} — Sıralı Görev Paketi (${selectedPoolItems.length} Madde)`);

  try {
    const batch = writeBatch(db);
    batch.set(doc(db, 'tasks', taskId), {
      id: taskId,
      title: resolvedTitle.slice(0, 200),
      description: options.description.trim().slice(0, 3000),
      task_mode: 'multi',
      items: serializedItems,
      assignee_uid: assignee.uid,
      assignee_name: assignee.full_name,
      assignee_title: assignee.custom_title || assignee.role_title,
      council_id: assignee.council_id || unit.council_id || '',
      council_name: cObj?.name || unit.council_name || '',
      unit_id: assignee.unit_id || unit.id || '',
      unit_name: uObj?.name || unit.name || '',
      start_date: options.start_date,
      due_date: options.due_date,
      status: 'Yeni',
      response_text: '',
      response_attachment_ids: [],
      has_response: 0,
      submitted_at: '',
      submitted_by_uid: '',
      submitted_by_name: '',
      created_by_uid: actor.uid,
      created_by_name: actor.full_name,
      attachment_ids: options.attachment_ids,
      created_at: serverTimestamp(),
    });

    for (const poolItem of selectedPoolItems) {
      batch.update(doc(db, 'task_pool', poolItem.id), {
        status: 'atandi',
        assigned_count: Number(poolItem.assigned_count || 0) + 1,
        last_assigned_at: nowIso,
        last_assigned_to_name: assignee.full_name,
        last_task_id: taskId,
        updated_at: serverTimestamp(),
      });
    }

    await batch.commit();

    await sendNotifications(
      [assignee.uid],
      'gorev',
      `Görev Havuzundan Atandı: ${resolvedTitle}`,
      `${unit.name} havuzundan sırayla seçilen ${serializedItems.length} madde atandı · Atayan: ${actor.full_name} · Son Teslim: ${options.due_date}`,
      'tasks'
    );

    await recordHighCouncilLog({
      actor,
      actionType: 'Görev Havuzundan Sıralı Görev Atandı',
      description: `${unit.name} havuzundan ${serializedItems.length} madde -> ${assignee.full_name} (${resolvedTitle})`,
      councilName: unit.council_name || '',
      unitName: unit.name,
      relatedEntityType: 'task',
      relatedEntityId: taskId,
      attachmentIds: options.attachment_ids,
    });

    return taskId;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `tasks/${taskId}`);
  }
}

// =========================================================================
// PROVINCIAL ORGANIZATIONS (TEŞKİLATLAR) — 81 PROVINCES
// =========================================================================

export function canManageAllOrganizations(user: PortalUser): boolean {
  return isFullViewerUser(user) || getScopeRank(user.scope) >= 2;
}

export function isProvinceLeaderUser(user: PortalUser): boolean {
  return Boolean(
    user.province_code &&
      user.province_code.length >= 2 &&
      (user.province_role === 'bas_il_temsilcilik_baskani' ||
        user.province_role === 'il_baskani' ||
        user.province_role === 'baskan_yardimcisi')
  );
}

async function syncUserProvinceRole(
  actor: PortalUser,
  linkedUid: string,
  provinceCode: string,
  roleType: ProvinceMemberRole | ''
): Promise<void> {
  if (!linkedUid || actor.scope !== 'top_executive') return;
  const isLeaderRole =
    roleType === 'bas_il_temsilcilik_baskani' ||
    roleType === 'il_baskani' ||
    roleType === 'baskan_yardimcisi';
  try {
    await updateDoc(doc(db, 'users', linkedUid), {
      province_code: isLeaderRole ? provinceCode : '',
      province_role: isLeaderRole ? roleType : '',
    });
  } catch (err) {
    console.warn('Kullanıcı il liderlik bağlantısı güncellenemedi:', err);
  }
}

export async function listProvinceOrganizations(
  user?: PortalUser
): Promise<ProvinceOrganization[]> {
  try {
    const q =
      user && !canManageAllOrganizations(user) && isProvinceLeaderUser(user) && user.province_code
        ? query(
            collection(db, 'province_organizations'),
            where('province_code', '==', user.province_code),
            limit(5)
          )
        : query(collection(db, 'province_organizations'), limit(120));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        id: String(raw.id || d.id),
        province_code: String(raw.province_code || ''),
        province_name: String(raw.province_name || getProvinceName(String(raw.province_code || ''))),
        region: String(raw.region || PROVINCE_BY_CODE.get(String(raw.province_code || ''))?.region || ''),
        status: (raw.status as ProvinceOrgStatus) || 'kurulum',
        designation: (raw.designation as ProvinceOrgDesignation) || 'standart',
        address_note: String(raw.address_note || ''),
        contact_note: String(raw.contact_note || ''),
        notes: String(raw.notes || ''),
        updated_by_uid: String(raw.updated_by_uid || ''),
        updated_by_name: String(raw.updated_by_name || ''),
        updated_at: tsToIso(raw.updated_at),
      };
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'province_organizations');
  }
}

export async function saveProvinceOrganization(
  actor: PortalUser,
  data: {
    province_code: string;
    status: ProvinceOrgStatus;
    designation?: ProvinceOrgDesignation;
    address_note: string;
    contact_note: string;
    notes: string;
  }
): Promise<void> {
  const code = String(data.province_code || '').padStart(2, '0');
  const prov = PROVINCE_BY_CODE.get(code);
  if (!prov) throw new Error('Geçersiz il kodu seçildi.');
  const docId = `il_${code}`;
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  const designation: ProvinceOrgDesignation = data.designation || 'standart';
  const desigLabel =
    designation === 'bas_il_merkez'
      ? 'Baş İl Merkez'
      : designation === 'bas_il_temsilcilik'
        ? 'Baş İl Temsilcilik'
        : 'İl Teşkilatı';
  try {
    const ref = doc(db, 'province_organizations', docId);
    const existing = await getDoc(ref);
    if (existing.exists()) {
      await updateDoc(ref, {
        status: data.status,
        designation,
        address_note: data.address_note.trim().slice(0, 600),
        contact_note: data.contact_note.trim().slice(0, 400),
        notes: data.notes.trim().slice(0, 2000),
        updated_by_uid: actor.uid,
        updated_by_name: actorName,
        updated_at: serverTimestamp(),
      });
    } else {
      await setDoc(ref, {
        id: docId,
        province_code: prov.code,
        province_name: prov.name,
        region: prov.region,
        status: data.status,
        designation,
        address_note: data.address_note.trim().slice(0, 600),
        contact_note: data.contact_note.trim().slice(0, 400),
        notes: data.notes.trim().slice(0, 2000),
        updated_by_uid: actor.uid,
        updated_by_name: actorName,
        updated_at: serverTimestamp(),
      });
    }
    await recordHighCouncilLog({
      actor,
      actionType: 'İl Teşkilatı Güncellendi',
      description: `${prov.code} ${prov.name} (${desigLabel}) durumu "${data.status}" olarak güncellendi.`,
      relatedEntityType: 'province_organization',
      relatedEntityId: docId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `province_organizations/${docId}`);
  }
}

export async function listProvinceMembers(user?: PortalUser): Promise<ProvinceMember[]> {
  try {
    const q =
      user && !canManageAllOrganizations(user) && isProvinceLeaderUser(user) && user.province_code
        ? query(
            collection(db, 'province_members'),
            where('province_code', '==', user.province_code),
            limit(300)
          )
        : query(collection(db, 'province_members'), limit(1000));
    const snap = await getDocs(q);
    const items = snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        id: String(raw.id || d.id),
        province_code: String(raw.province_code || ''),
        province_name: String(raw.province_name || getProvinceName(String(raw.province_code || ''))),
        role_type: (raw.role_type as ProvinceMemberRole) || 'teskilat_uyesi',
        full_name: String(raw.full_name || ''),
        title: String(raw.title || ''),
        phone: String(raw.phone || ''),
        email: String(raw.email || ''),
        linked_uid: String(raw.linked_uid || ''),
        notes: String(raw.notes || ''),
        is_archived: Number(raw.is_archived || 0),
        archived_by_name: raw.archived_by_name ? String(raw.archived_by_name) : undefined,
        archived_at: raw.archived_at ? String(raw.archived_at) : undefined,
        created_by_uid: String(raw.created_by_uid || ''),
        created_by_name: String(raw.created_by_name || ''),
        created_at: tsToIso(raw.created_at),
        updated_at: tsToIso(raw.updated_at),
      };
    });
    const order: Record<ProvinceMemberRole, number> = {
      bas_il_temsilcilik_baskani: 0,
      il_baskani: 1,
      baskan_yardimcisi: 2,
      sorumlu: 3,
      teskilat_uyesi: 4,
    };
    return items.sort(
      (a, b) =>
        a.province_code.localeCompare(b.province_code) ||
        (order[a.role_type] ?? 9) - (order[b.role_type] ?? 9) ||
        a.full_name.localeCompare(b.full_name, 'tr')
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'province_members');
  }
}

export async function createProvinceMember(
  actor: PortalUser,
  data: {
    province_code: string;
    role_type: ProvinceMemberRole;
    full_name: string;
    title: string;
    phone: string;
    email: string;
    linked_uid?: string;
    notes: string;
  }
): Promise<string> {
  const code = String(data.province_code || '').padStart(2, '0');
  const prov = PROVINCE_BY_CODE.get(code);
  if (!prov) throw new Error('Geçersiz il seçildi.');
  const cleanName = data.full_name.trim().slice(0, 150);
  if (!cleanName) throw new Error('Kişinin adı soyadı boş bırakılamaz.');
  const id = generateDocId('pmem');
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  try {
    await setDoc(doc(db, 'province_members', id), {
      id,
      province_code: prov.code,
      province_name: prov.name,
      role_type: data.role_type,
      full_name: cleanName,
      title: data.title.trim().slice(0, 150),
      phone: data.phone.trim().slice(0, 60),
      email: data.email.trim().slice(0, 180),
      linked_uid: String(data.linked_uid || '').trim().slice(0, 128),
      notes: data.notes.trim().slice(0, 1500),
      is_archived: 0,
      created_by_uid: actor.uid,
      created_by_name: actorName,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    if (data.linked_uid) {
      await syncUserProvinceRole(actor, data.linked_uid.trim(), prov.code, data.role_type);
    }
    await recordHighCouncilLog({
      actor,
      actionType: 'İl Kadrosuna Kişi Eklendi',
      description: `${prov.code} ${prov.name} — ${cleanName} (${data.title || data.role_type})`,
      relatedEntityType: 'province_member',
      relatedEntityId: id,
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `province_members/${id}`);
  }
}

export async function updateProvinceMember(
  actor: PortalUser,
  member: ProvinceMember,
  patch: {
    role_type: ProvinceMemberRole;
    full_name: string;
    title: string;
    phone: string;
    email: string;
    linked_uid?: string;
    notes: string;
  }
): Promise<void> {
  const cleanName = patch.full_name.trim().slice(0, 150);
  if (!cleanName) throw new Error('Kişinin adı soyadı boş bırakılamaz.');
  const nextLinkedUid = String(patch.linked_uid || '').trim().slice(0, 128);
  try {
    await updateDoc(doc(db, 'province_members', member.id), {
      role_type: patch.role_type,
      full_name: cleanName,
      title: patch.title.trim().slice(0, 150),
      phone: patch.phone.trim().slice(0, 60),
      email: patch.email.trim().slice(0, 180),
      linked_uid: nextLinkedUid,
      notes: patch.notes.trim().slice(0, 1500),
      updated_at: serverTimestamp(),
    });
    if (member.linked_uid && member.linked_uid !== nextLinkedUid) {
      await syncUserProvinceRole(actor, member.linked_uid, '', '');
    }
    if (nextLinkedUid) {
      await syncUserProvinceRole(actor, nextLinkedUid, member.province_code, patch.role_type);
    }
    await recordHighCouncilLog({
      actor,
      actionType: 'İl Kadrosu Güncellendi',
      description: `${member.province_code} ${member.province_name} — ${cleanName} bilgileri güncellendi.`,
      relatedEntityType: 'province_member',
      relatedEntityId: member.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `province_members/${member.id}`);
  }
}

export async function archiveProvinceMember(
  actor: PortalUser,
  member: ProvinceMember
): Promise<void> {
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  try {
    await updateDoc(doc(db, 'province_members', member.id), {
      is_archived: 1,
      archived_by_name: actorName,
      archived_at: new Date().toISOString().slice(0, 32),
      updated_at: serverTimestamp(),
    });
    if (member.linked_uid) {
      await syncUserProvinceRole(actor, member.linked_uid, '', '');
    }
    await recordHighCouncilLog({
      actor,
      actionType: 'İl Kadrosu Arşivlendi',
      description: `${member.province_code} ${member.province_name} — ${member.full_name} kadrodan arşive alındı.`,
      relatedEntityType: 'province_member',
      relatedEntityId: member.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `province_members/${member.id}`);
  }
}

export async function listProvinceEvents(user?: PortalUser): Promise<ProvinceEvent[]> {
  try {
    let rawDocs: Array<{ id: string; data: Record<string, unknown> }> = [];
    if (user && !canManageAllOrganizations(user) && isProvinceLeaderUser(user) && user.province_code) {
      const [inTargetsSnap, originSnap] = await Promise.all([
        getDocs(
          query(
            collection(db, 'province_events'),
            where('province_codes', 'array-contains', user.province_code),
            limit(300)
          )
        ),
        getDocs(
          query(
            collection(db, 'province_events'),
            where('origin_province_code', '==', user.province_code),
            limit(300)
          )
        ),
      ]);
      const seen = new Map<string, Record<string, unknown>>();
      for (const d of [...inTargetsSnap.docs, ...originSnap.docs]) {
        seen.set(d.id, d.data() as Record<string, unknown>);
      }
      rawDocs = Array.from(seen.entries()).map(([id, data]) => ({ id, data }));
    } else {
      const snap = await getDocs(query(collection(db, 'province_events'), limit(500)));
      rawDocs = snap.docs.map((d) => ({ id: d.id, data: d.data() as Record<string, unknown> }));
    }
    const items = await Promise.all(
      rawDocs.map(async ({ id, data: raw }) => {
        return {
          id: String(raw.id || id),
          title: String(raw.title || ''),
          topic: String(raw.topic || ''),
          description: String(raw.description || ''),
          event_date: String(raw.event_date || ''),
          event_time: String(raw.event_time || ''),
          location_detail: String(raw.location_detail || ''),
          province_codes: Array.isArray(raw.province_codes) ? raw.province_codes.map(String) : [],
          province_names: Array.isArray(raw.province_names) ? raw.province_names.map(String) : [],
          origin_province_code: String(raw.origin_province_code || ''),
          origin_province_name: String(raw.origin_province_name || ''),
          fee_amount: Number(raw.fee_amount || 0),
          fee_notes: String(raw.fee_notes || ''),
          status: (raw.status as ProvinceEventStatus) || 'Planlandı',
          is_sent: Number(raw.is_sent || 0),
          sent_at: String(raw.sent_at || ''),
          sent_by_name: String(raw.sent_by_name || ''),
          attachment_ids: Array.isArray(raw.attachment_ids) ? raw.attachment_ids.map(String) : [],
          attachments: await hydrateAttachments(raw.attachment_ids),
          is_archived: Number(raw.is_archived || 0),
          archived_by_name: raw.archived_by_name ? String(raw.archived_by_name) : undefined,
          archived_at: raw.archived_at ? String(raw.archived_at) : undefined,
          author_uid: String(raw.author_uid || ''),
          author_name: String(raw.author_name || ''),
          created_at: tsToIso(raw.created_at),
          updated_at: tsToIso(raw.updated_at),
        };
      })
    );
    return items.sort((a, b) => b.event_date.localeCompare(a.event_date));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'province_events');
  }
}

export async function createProvinceEvent(
  actor: PortalUser,
  data: {
    title: string;
    topic: string;
    description: string;
    event_date: string;
    event_time: string;
    location_detail: string;
    province_codes: string[];
    origin_province_code: string;
    fee_amount: number;
    fee_notes: string;
    status: ProvinceEventStatus;
    attachment_ids: string[];
  },
  options?: { sendNow?: boolean; members?: ProvinceMember[] }
): Promise<ProvinceEvent> {
  const cleanTitle = data.title.trim().slice(0, 200);
  if (!cleanTitle) throw new Error('Etkinlik başlığı boş bırakılamaz.');
  const codes = Array.from(
    new Set(
      data.province_codes
        .map((c) => String(c || '').padStart(2, '0'))
        .filter((c) => PROVINCE_BY_CODE.has(c))
    )
  ).slice(0, 81);
  if (codes.length === 0) throw new Error('Lütfen etkinliğin gerçekleşeceği en az bir il seçin.');

  const names = codes.map((c) => getProvinceName(c));
  const originCode = PROVINCE_BY_CODE.has(String(data.origin_province_code || '').padStart(2, '0'))
    ? String(data.origin_province_code).padStart(2, '0')
    : '';
  const originName = originCode ? getProvinceName(originCode) : '';
  const rawFee = Number(data.fee_amount);
  const feeAmount = Math.min(100000000, Math.max(0, Number.isFinite(rawFee) ? rawFee : 0));
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  const nowIso = new Date().toISOString();
  const id = generateDocId('pevt');
  const sendNow = Boolean(options?.sendNow);
  const finalStatus: ProvinceEventStatus = sendNow ? 'Yayınlandı' : data.status || 'Planlandı';
  const safeAttIds = (data.attachment_ids || []).slice(0, 20);

  try {
    await setDoc(doc(db, 'province_events', id), {
      id,
      title: cleanTitle,
      topic: data.topic.trim().slice(0, 200),
      description: data.description.trim().slice(0, 4000),
      event_date: String(data.event_date || nowIso.slice(0, 10)).slice(0, 30),
      event_time: data.event_time.trim().slice(0, 20),
      location_detail: data.location_detail.trim().slice(0, 400),
      province_codes: codes,
      province_names: names,
      origin_province_code: originCode,
      origin_province_name: originName,
      fee_amount: feeAmount,
      fee_notes: data.fee_notes.trim().slice(0, 500),
      status: finalStatus,
      is_sent: sendNow ? 1 : 0,
      sent_at: sendNow ? nowIso.slice(0, 32) : '',
      sent_by_name: sendNow ? actorName : '',
      attachment_ids: safeAttIds,
      is_archived: 0,
      author_uid: actor.uid,
      author_name: actorName,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });

    if (sendNow) {
      const targetMembers = (options?.members || []).filter(
        (m) => m.is_archived === 0 && m.linked_uid && codes.includes(m.province_code)
      );
      const notifyUids = targetMembers.map((m) => m.linked_uid);
      if (notifyUids.length > 0) {
        await sendNotifications(
          notifyUids,
          'duyuru',
          `Teşkilat Etkinliği: ${cleanTitle}`,
          `${names.slice(0, 5).join(', ')}${names.length > 5 ? ` ve ${names.length - 5} il` : ''} · Tarih: ${data.event_date}${data.event_time ? ` ${data.event_time}` : ''}${feeAmount > 0 ? ` · Ücret: ${formatCurrency(feeAmount)}` : ''}`,
          'organizations'
        );
      }
    }

    await recordHighCouncilLog({
      actor,
      actionType: sendNow ? 'Teşkilat Etkinliği Oluşturuldu ve Gönderildi' : 'Teşkilat Etkinliği Planlandı',
      description: `${cleanTitle} (${names.length} il: ${names.slice(0, 4).join(', ')}${names.length > 4 ? '...' : ''})${feeAmount > 0 ? ` · Ücret: ${formatCurrency(feeAmount)}` : ''}`,
      relatedEntityType: 'province_event',
      relatedEntityId: id,
      attachmentIds: safeAttIds,
    });

    return {
      id,
      title: cleanTitle,
      topic: data.topic.trim(),
      description: data.description.trim(),
      event_date: String(data.event_date || nowIso.slice(0, 10)),
      event_time: data.event_time.trim(),
      location_detail: data.location_detail.trim(),
      province_codes: codes,
      province_names: names,
      origin_province_code: originCode,
      origin_province_name: originName,
      fee_amount: feeAmount,
      fee_notes: data.fee_notes.trim(),
      status: finalStatus,
      is_sent: sendNow ? 1 : 0,
      sent_at: sendNow ? nowIso.slice(0, 32) : '',
      sent_by_name: sendNow ? actorName : '',
      attachment_ids: safeAttIds,
      attachments: [],
      is_archived: 0,
      author_uid: actor.uid,
      author_name: actorName,
      created_at: nowIso,
      updated_at: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `province_events/${id}`);
  }
}

export async function updateProvinceEvent(
  actor: PortalUser,
  event: ProvinceEvent,
  data: {
    title: string;
    topic: string;
    description: string;
    event_date: string;
    event_time: string;
    location_detail: string;
    province_codes: string[];
    origin_province_code: string;
    fee_amount: number;
    fee_notes: string;
    status: ProvinceEventStatus;
    attachment_ids: string[];
  }
): Promise<void> {
  const cleanTitle = data.title.trim().slice(0, 200);
  if (!cleanTitle) throw new Error('Etkinlik başlığı boş bırakılamaz.');
  const codes = Array.from(
    new Set(
      data.province_codes
        .map((c) => String(c || '').padStart(2, '0'))
        .filter((c) => PROVINCE_BY_CODE.has(c))
    )
  ).slice(0, 81);
  if (codes.length === 0) throw new Error('Lütfen en az bir il seçin.');
  const names = codes.map((c) => getProvinceName(c));
  const originCode = PROVINCE_BY_CODE.has(String(data.origin_province_code || '').padStart(2, '0'))
    ? String(data.origin_province_code).padStart(2, '0')
    : '';
  const originName = originCode ? getProvinceName(originCode) : '';
  const rawFee = Number(data.fee_amount);
  const feeAmount = Math.min(100000000, Math.max(0, Number.isFinite(rawFee) ? rawFee : 0));

  try {
    await updateDoc(doc(db, 'province_events', event.id), {
      title: cleanTitle,
      topic: data.topic.trim().slice(0, 200),
      description: data.description.trim().slice(0, 4000),
      event_date: String(data.event_date || event.event_date).slice(0, 30),
      event_time: data.event_time.trim().slice(0, 20),
      location_detail: data.location_detail.trim().slice(0, 400),
      province_codes: codes,
      province_names: names,
      origin_province_code: originCode,
      origin_province_name: originName,
      fee_amount: feeAmount,
      fee_notes: data.fee_notes.trim().slice(0, 500),
      status: data.status,
      attachment_ids: (data.attachment_ids || []).slice(0, 20),
      updated_at: serverTimestamp(),
    });
    await recordHighCouncilLog({
      actor,
      actionType: 'Teşkilat Etkinliği Güncellendi',
      description: `${cleanTitle} (${names.length} il) · Durum: ${data.status}${feeAmount > 0 ? ` · Ücret: ${formatCurrency(feeAmount)}` : ''}`,
      relatedEntityType: 'province_event',
      relatedEntityId: event.id,
      attachmentIds: data.attachment_ids,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `province_events/${event.id}`);
  }
}

export async function sendProvinceEvent(
  actor: PortalUser,
  event: ProvinceEvent,
  members: ProvinceMember[]
): Promise<number> {
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  const nowIso = new Date().toISOString();
  try {
    await updateDoc(doc(db, 'province_events', event.id), {
      status: event.status === 'Planlandı' ? 'Yayınlandı' : event.status,
      is_sent: 1,
      sent_at: nowIso.slice(0, 32),
      sent_by_name: actorName,
      updated_at: serverTimestamp(),
    });
    const notifyUids = members
      .filter((m) => m.is_archived === 0 && m.linked_uid && event.province_codes.includes(m.province_code))
      .map((m) => m.linked_uid);
    const uniqueUids = Array.from(new Set(notifyUids));
    if (uniqueUids.length > 0) {
      await sendNotifications(
        uniqueUids,
        'duyuru',
        `Teşkilat Etkinliği: ${event.title}`,
        `${event.province_names.slice(0, 5).join(', ')}${event.province_names.length > 5 ? ` ve ${event.province_names.length - 5} il` : ''} · Tarih: ${event.event_date}${event.event_time ? ` ${event.event_time}` : ''}${event.fee_amount > 0 ? ` · Ücret: ${formatCurrency(event.fee_amount)}` : ''}`,
        'organizations'
      );
    }
    await recordHighCouncilLog({
      actor,
      actionType: 'Teşkilat Etkinliği İllere Gönderildi',
      description: `"${event.title}" etkinliği ${event.province_codes.length} ile iletildi (${uniqueUids.length} bağlı hesaba bildirim).`,
      relatedEntityType: 'province_event',
      relatedEntityId: event.id,
    });
    return uniqueUids.length;
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `province_events/${event.id}`);
  }
}

export async function archiveProvinceEvent(
  actor: PortalUser,
  event: ProvinceEvent
): Promise<void> {
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  try {
    await updateDoc(doc(db, 'province_events', event.id), {
      is_archived: 1,
      status: 'İptal',
      archived_by_name: actorName,
      archived_at: new Date().toISOString().slice(0, 32),
      updated_at: serverTimestamp(),
    });
    await recordHighCouncilLog({
      actor,
      actionType: 'Teşkilat Etkinliği Arşivlendi',
      description: `"${event.title}" etkinliği arşive kaldırıldı.`,
      relatedEntityType: 'province_event',
      relatedEntityId: event.id,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `province_events/${event.id}`);
  }
}

// =========================================================================
// EXAM INTEGRATION: ACTIVITY LOGS, BATCH IMPORT & ROSTER PROMOTION
// =========================================================================

const ALLOWED_EXAM_NAMES: ExamName[] = [
  'Birim Başkanlığı Sınavı',
  'Birim Üyeliği Sınavı',
  'Kurul Başkanlığı Sınavı',
];

const ALLOWED_EXAM_STATUSES = new Set([
  '',
  'Giriş Yapıldı',
  'Devam Ediyor',
  'Tamamlandı',
  'Değerlendirildi',
  'Başarılı',
  'Başarısız',
]);

export async function updateExamResultPromoted(
  actor: PortalUser,
  examId: string,
  candidateFullName: string
): Promise<void> {
  try {
    await updateDoc(doc(db, 'exam_results', examId), {
      promoted_to_roster: 1,
    });
    await recordHighCouncilLog({
      actor,
      actionType: 'Sınav Adayı Yönetim Kadrosuna Aktarıldı',
      description: `${candidateFullName} sınav sonucu üzerinden Yönetim Kadrosuna aktarıldı.`,
      relatedEntityType: 'exam_result',
      relatedEntityId: examId,
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `exam_results/${examId}`);
  }
}

export async function listExamActivityLogs(): Promise<ExamActivityLog[]> {
  try {
    const snap = await getDocs(query(collection(db, 'exam_activity_logs'), limit(400)));
    const items = snap.docs.map((d) => {
      const raw = d.data() as Record<string, unknown>;
      return {
        id: String(raw.id || d.id),
        source_app: String(raw.source_app || ''),
        external_id: raw.external_id ? String(raw.external_id) : '',
        event_type: String(raw.event_type || ''),
        candidate_name: raw.candidate_name ? String(raw.candidate_name) : '',
        exam_name: raw.exam_name ? String(raw.exam_name) : '',
        detail: String(raw.detail || ''),
        occurred_at: String(raw.occurred_at || ''),
        imported_by_uid: String(raw.imported_by_uid || ''),
        imported_by_name: String(raw.imported_by_name || ''),
        created_at: tsToIso(raw.created_at),
      };
    });
    return items.sort(
      (a, b) =>
        b.occurred_at.localeCompare(a.occurred_at) || b.created_at.localeCompare(a.created_at)
    );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'exam_activity_logs');
  }
}

export async function createExamActivityLog(
  actor: PortalUser,
  data: {
    source_app: string;
    external_id?: string;
    event_type: string;
    candidate_name?: string;
    exam_name?: string;
    detail: string;
    occurred_at?: string;
  }
): Promise<string> {
  const id = generateDocId('elog');
  const actorName = (actor.full_name || actor.username || 'Yetkili').slice(0, 120);
  try {
    await setDoc(doc(db, 'exam_activity_logs', id), {
      id,
      source_app: (data.source_app || 'Harici Sınav Uygulaması').trim().slice(0, 100),
      external_id: (data.external_id || '').trim().slice(0, 128),
      event_type: (data.event_type || 'Sınav Hareketi').trim().slice(0, 100),
      candidate_name: (data.candidate_name || '').trim().slice(0, 150),
      exam_name: (data.exam_name || '').trim().slice(0, 150),
      detail: (data.detail || '-').trim().slice(0, 2000),
      occurred_at: (data.occurred_at || new Date().toISOString()).trim().slice(0, 40),
      imported_by_uid: actor.uid,
      imported_by_name: actorName,
      created_at: serverTimestamp(),
    });
    return id;
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `exam_activity_logs/${id}`);
  }
}

export interface IncomingExamResultPayload {
  external_id?: string;
  source_app?: string;
  exam_name?: string;
  candidate_first_name: string;
  candidate_last_name: string;
  candidate_phone?: string;
  candidate_birth_date?: string;
  target_council_id?: string;
  target_council_name?: string;
  target_unit_id?: string;
  target_unit_name?: string;
  session1_correct?: number;
  session1_wrong?: number;
  session2_correct?: number;
  session2_wrong?: number;
  exam_status?: string;
  exam_date?: string;
  notes?: string;
}

export interface IncomingExamActivityPayload {
  external_id?: string;
  source_app?: string;
  event_type: string;
  candidate_name?: string;
  exam_name?: string;
  detail: string;
  occurred_at?: string;
}

export async function importExamBatch(
  actor: PortalUser,
  councils: Council[],
  units: Unit[],
  incomingResults: IncomingExamResultPayload[],
  incomingActivities: IncomingExamActivityPayload[]
): Promise<{ importedResults: number; skippedResults: number; importedActivities: number; skippedActivities: number; ackedIds: string[] }> {
  const existingExams = await listExamResults();
  const existingActivities = await listExamActivityLogs();
  const existingExamExtIds = new Set(
    existingExams.map((e) => (e.external_id || '').trim()).filter(Boolean)
  );
  const existingActExtIds = new Set(
    existingActivities.map((a) => (a.external_id || '').trim()).filter(Boolean)
  );

  let importedResults = 0;
  let skippedResults = 0;
  let importedActivities = 0;
  let skippedActivities = 0;
  const ackedIds: string[] = [];

  for (const r of incomingResults) {
    const extId = String(r.external_id || '').trim().slice(0, 128);
    if (extId && existingExamExtIds.has(extId)) {
      skippedResults += 1;
      ackedIds.push(extId);
      continue;
    }
    const firstName = String(r.candidate_first_name || '').trim().slice(0, 100);
    const lastName = String(r.candidate_last_name || '').trim().slice(0, 100);
    if (!firstName || !lastName) {
      skippedResults += 1;
      continue;
    }
    const examName: ExamName = ALLOWED_EXAM_NAMES.includes(r.exam_name as ExamName)
      ? (r.exam_name as ExamName)
      : 'Birim Üyeliği Sınavı';
    const statusRaw = String(r.exam_status || '').trim();
    const examStatus = (ALLOWED_EXAM_STATUSES.has(statusRaw) ? statusRaw : 'Tamamlandı') as ExamResult['exam_status'];

    const matchedCouncil =
      councils.find((c) => c.id === r.target_council_id) ||
      (r.target_council_name
        ? councils.find((c) => c.name.toLowerCase() === r.target_council_name!.trim().toLowerCase())
        : undefined);
    const matchedUnit =
      units.find((u) => u.id === r.target_unit_id) ||
      (r.target_unit_name
        ? units.find((u) => u.name.toLowerCase() === r.target_unit_name!.trim().toLowerCase())
        : undefined);

    await createExamResult(actor, councils, units, {
      exam_name: examName,
      candidate_first_name: firstName,
      candidate_last_name: lastName,
      candidate_phone: String(r.candidate_phone || ''),
      candidate_birth_date: String(r.candidate_birth_date || ''),
      target_council_id: matchedCouncil?.id || matchedUnit?.council_id || '',
      target_unit_id: matchedUnit?.id || '',
      session1_correct: Math.max(0, Number(r.session1_correct || 0)),
      session1_wrong: Math.max(0, Number(r.session1_wrong || 0)),
      session2_correct: Math.max(0, Number(r.session2_correct || 0)),
      session2_wrong: Math.max(0, Number(r.session2_wrong || 0)),
      notes: String(r.notes || ''),
      attachment_ids: [],
      source_app: String(r.source_app || 'Harici Sınav Uygulaması'),
      external_id: extId,
      exam_status: examStatus,
      exam_date: String(r.exam_date || new Date().toISOString().slice(0, 10)),
      promoted_to_roster: 0,
    });
    importedResults += 1;
    if (extId) {
      existingExamExtIds.add(extId);
      ackedIds.push(extId);
    }
  }

  for (const a of incomingActivities) {
    const extId = String(a.external_id || '').trim().slice(0, 128);
    if (extId && existingActExtIds.has(extId)) {
      skippedActivities += 1;
      ackedIds.push(extId);
      continue;
    }
    if (!String(a.detail || '').trim() && !String(a.event_type || '').trim()) {
      skippedActivities += 1;
      continue;
    }
    await createExamActivityLog(actor, {
      source_app: String(a.source_app || 'Harici Sınav Uygulaması'),
      external_id: extId,
      event_type: String(a.event_type || 'Sınav Hareketi'),
      candidate_name: String(a.candidate_name || ''),
      exam_name: String(a.exam_name || ''),
      detail: String(a.detail || a.event_type || '-'),
      occurred_at: String(a.occurred_at || new Date().toISOString()),
    });
    importedActivities += 1;
    if (extId) {
      existingActExtIds.add(extId);
      ackedIds.push(extId);
    }
  }

  if (importedResults > 0 || importedActivities > 0) {
    await recordHighCouncilLog({
      actor,
      actionType: 'Harici Sınav Verisi Aktarıldı',
      description: `${importedResults} sınav sonucu, ${importedActivities} sınav hareketi aktarıldı (${skippedResults + skippedActivities} mükerrer/eksik atlandı).`,
      relatedEntityType: 'exam_result',
      relatedEntityId: 'batch_import',
    });
  }

  return { importedResults, skippedResults, importedActivities, skippedActivities, ackedIds };
}

// =========================================================================
// PERSONAL NOTES (PRIVATE + SHARED COLLABORATORS + UNLIMITED TEXT CHUNKING)
// =========================================================================

const NOTE_INLINE_CHAR_LIMIT = 240000;

async function hydratePersonalNote(raw: Record<string, unknown>, id: string): Promise<PersonalNote> {
  const attachmentIds = Array.isArray(raw.attachment_ids)
    ? raw.attachment_ids.filter((x): x is string => typeof x === 'string')
    : [];
  const sharedWithUids = Array.isArray(raw.shared_with_uids)
    ? raw.shared_with_uids.filter((x): x is string => typeof x === 'string')
    : [];
  const sharedWithNames = Array.isArray(raw.shared_with_names)
    ? raw.shared_with_names.filter((x): x is string => typeof x === 'string')
    : [];
  const bodyFileId = raw.body_file_id ? String(raw.body_file_id) : '';

  let bodyText = String(raw.body_text || '');
  if (bodyFileId) {
    try {
      const { blob } = await fetchFileBlob(bodyFileId);
      const fullText = await blob.text();
      if (fullText) bodyText = fullText;
    } catch {
      // Fallback gracefully to inline preview if chunk fetch fails
    }
  }

  const attachments = await hydrateAttachments(attachmentIds);
  return {
    id: String(raw.id || id),
    owner_uid: String(raw.owner_uid || ''),
    owner_name: String(raw.owner_name || ''),
    owner_title: String(raw.owner_title || ''),
    owner_scope: String(raw.owner_scope || ''),
    page_number: Number(raw.page_number || 1),
    title: String(raw.title || 'İsimsiz Sayfa'),
    body_text: bodyText,
    body_file_id: bodyFileId,
    attachment_ids: attachmentIds,
    attachments,
    shared_with_uids: sharedWithUids,
    shared_with_names: sharedWithNames,
    last_edited_by_name: raw.last_edited_by_name ? String(raw.last_edited_by_name) : '',
    is_archived: Number(raw.is_archived || 0),
    created_at: tsToIso(raw.created_at),
    updated_at: tsToIso(raw.updated_at),
  };
}

export async function listMyPersonalNotes(user: PortalUser): Promise<PersonalNote[]> {
  try {
    const snap = await getDocs(
      query(collection(db, 'personal_notes'), where('owner_uid', '==', user.uid), limit(300))
    );
    const items = await Promise.all(
      snap.docs.map((d) => hydratePersonalNote(d.data() as Record<string, unknown>, d.id))
    );
    return items
      .filter((n) => n.is_archived === 0)
      .sort((a, b) => a.page_number - b.page_number || a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'personal_notes');
  }
}

export async function listSharedWithMePersonalNotes(user: PortalUser): Promise<PersonalNote[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'personal_notes'),
        where('shared_with_uids', 'array-contains', user.uid),
        limit(300)
      )
    );
    const items = await Promise.all(
      snap.docs.map((d) => hydratePersonalNote(d.data() as Record<string, unknown>, d.id))
    );
    return items
      .filter((n) => n.is_archived === 0 && n.owner_uid !== user.uid)
      .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'personal_notes');
  }
}

export async function listAllPersonalNotesForQueen(queenUser: PortalUser): Promise<PersonalNote[]> {
  if (!isQueenUser(queenUser)) {
    throw new Error('Diğer yetkililerin notlarına yalnızca Cadıların Kraliçesi erişebilir.');
  }
  try {
    const snap = await getDocs(query(collection(db, 'personal_notes'), limit(1000)));
    const items = await Promise.all(
      snap.docs.map((d) => hydratePersonalNote(d.data() as Record<string, unknown>, d.id))
    );
    return items
      .filter((n) => n.is_archived === 0)
      .sort(
        (a, b) =>
          a.owner_name.localeCompare(b.owner_name, 'tr') ||
          a.page_number - b.page_number ||
          a.created_at.localeCompare(b.created_at)
      );
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'personal_notes');
  }
}

export async function listPersonalNotesByOwnerForQueen(
  queenUser: PortalUser,
  ownerUid: string
): Promise<PersonalNote[]> {
  if (!isQueenUser(queenUser) && queenUser.uid !== ownerUid) {
    throw new Error('Diğer yetkililerin notlarına yalnızca Cadıların Kraliçesi erişebilir.');
  }
  try {
    const snap = await getDocs(
      query(collection(db, 'personal_notes'), where('owner_uid', '==', ownerUid), limit(300))
    );
    const items = await Promise.all(
      snap.docs.map((d) => hydratePersonalNote(d.data() as Record<string, unknown>, d.id))
    );
    return items
      .filter((n) => n.is_archived === 0)
      .sort((a, b) => a.page_number - b.page_number || a.created_at.localeCompare(b.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'personal_notes');
  }
}

async function encodeNoteBodyForStorage(
  actor: PortalUser,
  noteId: string,
  fullText: string
): Promise<{ inlineBody: string; bodyFileId: string }> {
  if (fullText.length <= NOTE_INLINE_CHAR_LIMIT) {
    return { inlineBody: fullText, bodyFileId: '' };
  }
  const blob = new Blob([fullText], { type: 'text/plain;charset=utf-8' });
  const textFile = new File([blob], `not-icerik-${noteId}.txt`, { type: 'text/plain;charset=utf-8' });
  const [uploaded] = await uploadFilesToFirestore(
    [textFile],
    {
      category: 'kisisel_not_metin',
      visibility: 'private_note',
      council_id: actor.council_id || '',
      unit_id: actor.unit_id || '',
      note_id: noteId,
    },
    actor
  );
  return {
    inlineBody: fullText.slice(0, NOTE_INLINE_CHAR_LIMIT),
    bodyFileId: uploaded?.id || '',
  };
}

export async function createPersonalNote(
  user: PortalUser,
  data: {
    page_number: number;
    title: string;
    body_text?: string;
    attachment_ids?: string[];
  }
): Promise<PersonalNote> {
  const id = generateDocId('pnote');
  const title = (data.title.trim() || `Sayfa ${data.page_number}`).slice(0, 200);
  const fullBody = String(data.body_text || '');
  const attachmentIds = (data.attachment_ids || []).slice(0, 60);
  const ownerTitle = (user.custom_title || user.role_title || '').slice(0, 150);
  const ownerName = (user.full_name || user.username || 'Yetkili').slice(0, 150);
  try {
    const { inlineBody, bodyFileId } = await encodeNoteBodyForStorage(user, id, fullBody);
    await setDoc(doc(db, 'personal_notes', id), {
      id,
      owner_uid: user.uid,
      owner_name: ownerName,
      owner_title: ownerTitle,
      owner_scope: user.scope,
      page_number: Math.max(1, Math.floor(data.page_number)),
      title,
      body_text: inlineBody,
      body_file_id: bodyFileId,
      attachment_ids: attachmentIds,
      shared_with_uids: [],
      shared_with_names: [],
      last_edited_by_name: ownerName,
      is_archived: 0,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
    const nowIso = new Date().toISOString();
    return {
      id,
      owner_uid: user.uid,
      owner_name: ownerName,
      owner_title: ownerTitle,
      owner_scope: user.scope,
      page_number: Math.max(1, Math.floor(data.page_number)),
      title,
      body_text: fullBody,
      body_file_id: bodyFileId,
      attachment_ids: attachmentIds,
      attachments: await hydrateAttachments(attachmentIds),
      shared_with_uids: [],
      shared_with_names: [],
      last_edited_by_name: ownerName,
      is_archived: 0,
      created_at: nowIso,
      updated_at: nowIso,
    };
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `personal_notes/${id}`);
  }
}

export async function updatePersonalNote(
  user: PortalUser,
  note: PersonalNote,
  patch: {
    title?: string;
    body_text?: string;
    page_number?: number;
    attachment_ids?: string[];
  }
): Promise<{ body_file_id: string }> {
  const isOwner = note.owner_uid === user.uid;
  const isCollaborator = Array.isArray(note.shared_with_uids) && note.shared_with_uids.includes(user.uid);
  if (!isOwner && !isCollaborator) {
    throw new Error('Bu not sayfasını düzenleme yetkiniz yok.');
  }
  const editorName = (user.full_name || user.username || 'Yetkili').slice(0, 150);
  const fullBody = patch.body_text !== undefined ? patch.body_text : note.body_text;
  try {
    let bodyFileId = note.body_file_id || '';
    let inlineBody = fullBody;
    if (patch.body_text !== undefined) {
      const encoded = await encodeNoteBodyForStorage(user, note.id, fullBody);
      inlineBody = encoded.inlineBody;
      bodyFileId = encoded.bodyFileId;
    }

    const basePayload: Record<string, unknown> = {
      title: (patch.title !== undefined ? patch.title.trim() || `Sayfa ${note.page_number}` : note.title).slice(0, 200),
      body_text: inlineBody,
      body_file_id: bodyFileId,
      attachment_ids: (patch.attachment_ids !== undefined ? patch.attachment_ids : note.attachment_ids).slice(0, 60),
      last_edited_by_name: editorName,
      updated_at: serverTimestamp(),
    };
    if (isOwner) {
      basePayload.owner_name = editorName;
      basePayload.owner_title = (user.custom_title || user.role_title || note.owner_title).slice(0, 150);
      basePayload.owner_scope = user.scope;
      basePayload.page_number = patch.page_number !== undefined ? Math.max(1, Math.floor(patch.page_number)) : note.page_number;
    }

    await updateDoc(doc(db, 'personal_notes', note.id), basePayload);
    return { body_file_id: bodyFileId };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `personal_notes/${note.id}`);
  }
}

export async function updatePersonalNoteCollaborators(
  owner: PortalUser,
  note: PersonalNote,
  collaborators: Array<{ uid: string; full_name: string }>
): Promise<{ uids: string[]; names: string[] }> {
  if (note.owner_uid !== owner.uid) {
    throw new Error('Yalnızca not sayfasının sahibi kişi davet edebilir veya çıkarabilir.');
  }
  const dedupMap = new Map<string, string>();
  for (const c of collaborators) {
    const uid = String(c.uid || '').trim().slice(0, 128);
    if (!uid || uid === owner.uid) continue;
    dedupMap.set(uid, String(c.full_name || 'Yetkili').trim().slice(0, 150));
  }
  const nextUids = Array.from(dedupMap.keys()).slice(0, 50);
  const nextNames = nextUids.map((uid) => dedupMap.get(uid) || 'Yetkili');
  const prevSet = new Set(note.shared_with_uids || []);
  const newlyInvited = nextUids.filter((uid) => !prevSet.has(uid));

  try {
    await updateDoc(doc(db, 'personal_notes', note.id), {
      shared_with_uids: nextUids,
      shared_with_names: nextNames,
      last_edited_by_name: (owner.full_name || owner.username || note.owner_name).slice(0, 150),
      updated_at: serverTimestamp(),
    });
    if (newlyInvited.length > 0) {
      await sendNotifications(
        newlyInvited,
        'duyuru',
        `Ortak Not Daveti: ${note.title}`,
        `${owner.full_name || owner.username} sizi "${note.title}" not sayfasına ortak çalışmak üzere davet etti.`,
        'personal_notes'
      );
    }
    return { uids: nextUids, names: nextNames };
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `personal_notes/${note.id}`);
  }
}

export async function softArchivePersonalNote(
  user: PortalUser,
  note: PersonalNote
): Promise<void> {
  if (note.owner_uid !== user.uid) {
    throw new Error('Yalnızca kendi not sayfalarınızı arşivleyebilirsiniz.');
  }
  try {
    await updateDoc(doc(db, 'personal_notes', note.id), {
      is_archived: 1,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `personal_notes/${note.id}`);
  }
}



