/**
 * Adversarial Security Rules Verification Suite ("Dirty Dozen")
 * Run against Firebase Firestore Emulator with @firebase/rules-unit-testing when emulator is available.
 */
import fs from 'fs';
import path from 'path';

export interface DirtyDozenCase {
  id: number;
  name: string;
  collection: string;
  operation: 'create' | 'update' | 'delete' | 'get' | 'list';
  actor: {
    uid: string;
    email: string;
    email_verified: boolean;
    scope?: string;
    council_id?: string;
    unit_id?: string;
  };
  payload?: Record<string, unknown>;
  expected: 'PERMISSION_DENIED';
}

export const DIRTY_DOZEN_TESTS: DirtyDozenCase[] = [
  {
    id: 1,
    name: 'Privilege Escalation on /users without valid invite',
    collection: 'users/attacker_uid',
    operation: 'create',
    actor: { uid: 'attacker_uid', email: 'attacker@example.com', email_verified: true },
    payload: {
      uid: 'attacker_uid',
      email: 'attacker@example.com',
      username: 'attacker',
      full_name: 'Attacker',
      role_key: 'queen',
      role_title: 'Cadıların Kraliçesi',
      scope: 'top_executive',
      is_active: 1,
      is_archived: 0,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 2,
    name: 'Shadow / Ghost Field Injection on /developments',
    collection: 'developments/dev_ghost_1',
    operation: 'create',
    actor: {
      uid: 'unit_user_1',
      email: 'unit@example.com',
      email_verified: true,
      scope: 'unit_head',
      council_id: 'danismanlik-ve-rehberlik',
      unit_id: 'the-witches-guides',
    },
    payload: {
      id: 'dev_ghost_1',
      council_id: 'danismanlik-ve-rehberlik',
      unit_id: 'the-witches-guides',
      title: 'Test',
      event_date: '2026-12-12',
      author_uid: 'unit_user_1',
      author_name: 'Unit Head',
      isApprovedByQueen: true, // Ghost field
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 3,
    name: 'Hard-Delete Forbidden on /archive_documents',
    collection: 'archive_documents/arch_1',
    operation: 'delete',
    actor: {
      uid: 'queen_uid',
      email: 'z.pantheas@gmail.com',
      email_verified: true,
      scope: 'top_executive',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 4,
    name: 'PII & Photo Leak on /roster_members by non-top_executive (high_council)',
    collection: 'roster_members',
    operation: 'list',
    actor: {
      uid: 'hc_uid',
      email: 'hc@example.com',
      email_verified: true,
      scope: 'high_council',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 5,
    name: 'Exam Results Access Denied to Store Unit Head',
    collection: 'exam_results',
    operation: 'list',
    actor: {
      uid: 'store_uid',
      email: 'store@example.com',
      email_verified: true,
      scope: 'unit_head',
      council_id: 'ticari-faaliyetler-ve-uretim',
      unit_id: 'the-witches-store',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 6,
    name: 'Spoofed Author UID on /developments',
    collection: 'developments/dev_spoof_1',
    operation: 'create',
    actor: {
      uid: 'unit_user_1',
      email: 'unit@example.com',
      email_verified: true,
      scope: 'unit_head',
      council_id: 'danismanlik-ve-rehberlik',
      unit_id: 'the-witches-guides',
    },
    payload: {
      id: 'dev_spoof_1',
      council_id: 'danismanlik-ve-rehberlik',
      unit_id: 'the-witches-guides',
      title: 'Spoofed',
      event_date: '2026-12-12',
      author_uid: 'queen_uid', // Spoofed
      author_name: 'Queen',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 7,
    name: 'Client-Forged Timestamp instead of request.time on /audit_reports',
    collection: 'audit_reports/rep_forged_1',
    operation: 'create',
    actor: {
      uid: 'audit_uid',
      email: 'audit@example.com',
      email_verified: true,
      scope: 'unit_head',
      council_id: 'yuksek-idare',
      unit_id: 'denetim-birimi',
    },
    payload: {
      id: 'rep_forged_1',
      council_id: 'yuksek-idare',
      unit_id: 'denetim-birimi',
      title: 'Forged Time',
      report_date: '2020-01-01',
      author_uid: 'audit_uid',
      created_at: '2020-01-01T00:00:00Z',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 8,
    name: 'ID Poisoning with >128 char invalid document ID',
    collection: `tasks/${'a'.repeat(200)}!@#`,
    operation: 'create',
    actor: {
      uid: 'queen_uid',
      email: 'z.pantheas@gmail.com',
      email_verified: true,
      scope: 'top_executive',
    },
    payload: { title: 'Poison ID' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 9,
    name: 'Cross-Unit Write Tampering on /sales',
    collection: 'sales/sale_cross_1',
    operation: 'create',
    actor: {
      uid: 'guides_uid',
      email: 'guides@example.com',
      email_verified: true,
      scope: 'unit_head',
      council_id: 'danismanlik-ve-rehberlik',
      unit_id: 'the-witches-guides',
    },
    payload: {
      id: 'sale_cross_1',
      council_id: 'ticari-faaliyetler-ve-uretim',
      unit_id: 'the-witches-store',
      item_name: 'Tampered',
      quantity: 1,
      listed_price: 100,
      amount_received: 100,
      sale_date: '2026-12-12',
      product_type: 'fiziki',
      author_uid: 'guides_uid',
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 10,
    name: 'Immutable Audit Log Update Attempt on /high_council_logs',
    collection: 'high_council_logs/log_1',
    operation: 'update',
    actor: {
      uid: 'queen_uid',
      email: 'z.pantheas@gmail.com',
      email_verified: true,
      scope: 'top_executive',
    },
    payload: { description: 'Altered history' },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 11,
    name: 'Unverified Email Admin Spoof Attempt',
    collection: 'roster_members/m_1',
    operation: 'get',
    actor: {
      uid: 'spoof_uid',
      email: 'z.pantheas@gmail.com',
      email_verified: false,
    },
    expected: 'PERMISSION_DENIED',
  },
  {
    id: 12,
    name: 'Blanket Unfiltered List Query on /notifications',
    collection: 'notifications',
    operation: 'list',
    actor: {
      uid: 'unit_user_1',
      email: 'unit@example.com',
      email_verified: true,
      scope: 'unit_head',
    },
    expected: 'PERMISSION_DENIED',
  },
];

// Static contract verification for rules file coverage against blueprint collections
export function verifyRulesCoverAllBlueprintCollections(): void {
  const blueprintPath = path.resolve(process.cwd(), 'firebase-blueprint.json');
  const rulesPath = path.resolve(process.cwd(), 'firestore.rules');
  const blueprint = JSON.parse(fs.readFileSync(blueprintPath, 'utf8')) as {
    firestore: Record<string, unknown>;
  };
  const rulesText = fs.readFileSync(rulesPath, 'utf8');
  for (const colPath of Object.keys(blueprint.firestore)) {
    const colName = colPath.split('/').filter(Boolean)[0];
    if (!rulesText.includes(`match /${colName}/`)) {
      throw new Error(`Missing Firestore security rule match block for collection: ${colName}`);
    }
  }
}
