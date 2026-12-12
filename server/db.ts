import Database from 'better-sqlite3';
import fs from 'fs';
import path from 'path';

const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');

if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(UPLOAD_DIR)) {
  fs.mkdirSync(UPLOAD_DIR, { recursive: true });
}

export const DB_PATH = path.resolve(DATA_DIR, 'witches_portal.db');
export const db = new Database(DB_PATH);

db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

export function initDatabase() {
  db.exec(`
    CREATE TABLE IF NOT EXISTS councils (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      chair_role_title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS units (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      council_id INTEGER NOT NULL REFERENCES councils(id),
      slug TEXT NOT NULL UNIQUE,
      name TEXT NOT NULL UNIQUE,
      head_role_title TEXT NOT NULL,
      panel_type TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS role_definitions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      role_key TEXT NOT NULL UNIQUE,
      title TEXT NOT NULL,
      scope TEXT NOT NULL,
      council_id INTEGER REFERENCES councils(id),
      unit_id INTEGER REFERENCES units(id),
      permissions_json TEXT NOT NULL DEFAULT '[]',
      is_system INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS users (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL UNIQUE,
      full_name TEXT NOT NULL,
      password_hash TEXT NOT NULL,
      role_key TEXT NOT NULL,
      role_title TEXT NOT NULL,
      scope TEXT NOT NULL,
      council_id INTEGER REFERENCES councils(id),
      unit_id INTEGER REFERENCES units(id),
      custom_title TEXT NOT NULL DEFAULT '',
      permissions_json TEXT NOT NULL DEFAULT '[]',
      is_active INTEGER NOT NULL DEFAULT 1,
      is_archived INTEGER NOT NULL DEFAULT 0,
      must_change_password INTEGER NOT NULL DEFAULT 0,
      last_login_at TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      token_hash TEXT NOT NULL UNIQUE,
      user_agent TEXT NOT NULL DEFAULT '',
      ip_address TEXT NOT NULL DEFAULT '',
      is_active INTEGER NOT NULL DEFAULT 1,
      last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS password_reset_requests (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      username TEXT NOT NULL,
      note TEXT NOT NULL DEFAULT '',
      status TEXT NOT NULL DEFAULT 'bekliyor',
      resolved_by_name TEXT,
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      resolved_at TEXT
    );

    CREATE TABLE IF NOT EXISTS files (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      stored_name TEXT NOT NULL UNIQUE,
      original_name TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      category TEXT NOT NULL DEFAULT 'genel',
      uploader_id INTEGER REFERENCES users(id),
      council_id INTEGER REFERENCES councils(id),
      unit_id INTEGER REFERENCES units(id),
      visibility TEXT NOT NULL DEFAULT 'unit',
      is_archived INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS developments (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      council_id INTEGER NOT NULL REFERENCES councils(id),
      unit_id INTEGER NOT NULL REFERENCES units(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      event_date TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory_items (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unit_id INTEGER NOT NULL REFERENCES units(id),
      product_name TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      stock_quantity INTEGER NOT NULL DEFAULT 0,
      unit_price REAL NOT NULL DEFAULT 0,
      entry_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_by_id INTEGER NOT NULL REFERENCES users(id),
      created_by_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS inventory_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      inventory_id INTEGER NOT NULL REFERENCES inventory_items(id),
      product_name TEXT NOT NULL,
      change_amount INTEGER NOT NULL,
      previous_qty INTEGER NOT NULL,
      new_qty INTEGER NOT NULL,
      reason TEXT NOT NULL,
      actor_id INTEGER NOT NULL REFERENCES users(id),
      actor_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS sales (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      council_id INTEGER NOT NULL REFERENCES councils(id),
      unit_id INTEGER NOT NULL REFERENCES units(id),
      inventory_id INTEGER REFERENCES inventory_items(id),
      item_name TEXT NOT NULL,
      quantity INTEGER NOT NULL DEFAULT 1,
      customer_name TEXT NOT NULL DEFAULT '',
      customer_info TEXT NOT NULL DEFAULT '',
      listed_price REAL NOT NULL DEFAULT 0,
      amount_received REAL NOT NULL DEFAULT 0,
      sale_date TEXT NOT NULL,
      appointment_date TEXT,
      description TEXT NOT NULL DEFAULT '',
      product_type TEXT NOT NULL DEFAULT 'hizmet',
      ship_due_date TEXT,
      shipping_status TEXT,
      is_shipped INTEGER NOT NULL DEFAULT 0,
      shipped_at TEXT,
      tracking_number TEXT,
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      council_id INTEGER NOT NULL REFERENCES councils(id),
      unit_id INTEGER NOT NULL REFERENCES units(id),
      title TEXT NOT NULL,
      report_date TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      body_text TEXT NOT NULL DEFAULT '',
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_report_replies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL REFERENCES audit_reports(id),
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      author_title TEXT NOT NULL,
      reply_text TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS audit_minutes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      report_id INTEGER NOT NULL REFERENCES audit_reports(id),
      title TEXT NOT NULL,
      minute_date TEXT NOT NULL,
      body_text TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS marketing_goals (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unit_id INTEGER NOT NULL REFERENCES units(id),
      period_month TEXT NOT NULL,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      target_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Devam ediyor',
      completion_rate INTEGER NOT NULL DEFAULT 0,
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS marketing_strategies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      unit_id INTEGER NOT NULL REFERENCES units(id),
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      campaign_date TEXT NOT NULL,
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS financial_entries (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      period_month TEXT NOT NULL,
      entry_type TEXT NOT NULL CHECK(entry_type IN ('gelir', 'gider')),
      source_or_place TEXT NOT NULL,
      category TEXT NOT NULL DEFAULT '',
      description TEXT NOT NULL DEFAULT '',
      amount REAL NOT NULL DEFAULT 0,
      entry_date TEXT NOT NULL,
      related_council_id INTEGER REFERENCES councils(id),
      related_unit_id INTEGER REFERENCES units(id),
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS financial_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      entry_id INTEGER NOT NULL REFERENCES financial_entries(id),
      previous_source_or_place TEXT NOT NULL,
      previous_category TEXT NOT NULL,
      previous_description TEXT NOT NULL,
      previous_amount REAL NOT NULL,
      previous_date TEXT NOT NULL,
      editor_id INTEGER NOT NULL REFERENCES users(id),
      editor_name TEXT NOT NULL,
      reason TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS intelligence_reports (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_unit_id INTEGER NOT NULL REFERENCES units(id),
      source_unit_name TEXT NOT NULL,
      title TEXT NOT NULL,
      report_date TEXT NOT NULL,
      body_text TEXT NOT NULL,
      sent_to_crisis_unit INTEGER NOT NULL DEFAULT 0,
      sent_to_council_chair INTEGER NOT NULL DEFAULT 0,
      is_private_to_crisis INTEGER NOT NULL DEFAULT 0,
      author_id INTEGER NOT NULL REFERENCES users(id),
      author_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS emergency_broadcasts (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      body_text TEXT NOT NULL,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      sender_title TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'aktif' CHECK(status IN ('aktif', 'sona_erdi')),
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      published_at TEXT NOT NULL DEFAULT (datetime('now')),
      closed_at TEXT
    );

    CREATE TABLE IF NOT EXISTS emergency_reads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      broadcast_id INTEGER NOT NULL REFERENCES emergency_broadcasts(id),
      user_id INTEGER NOT NULL REFERENCES users(id),
      read_at TEXT NOT NULL DEFAULT (datetime('now')),
      UNIQUE(broadcast_id, user_id)
    );

    CREATE TABLE IF NOT EXISTS directives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      sender_title TEXT NOT NULL,
      sender_unit_id INTEGER REFERENCES units(id),
      sender_unit_name TEXT,
      target_type TEXT NOT NULL CHECK(target_type IN ('council', 'unit')),
      target_council_id INTEGER REFERENCES councils(id),
      target_unit_id INTEGER REFERENCES units(id),
      title TEXT NOT NULL,
      body_text TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      read_by_name TEXT,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS correspondence (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      sender_id INTEGER NOT NULL REFERENCES users(id),
      sender_name TEXT NOT NULL,
      sender_title TEXT NOT NULL,
      sender_council_id INTEGER REFERENCES councils(id),
      sender_unit_id INTEGER REFERENCES units(id),
      recipient_council_id INTEGER NOT NULL REFERENCES councils(id),
      title TEXT NOT NULL,
      body_text TEXT NOT NULL,
      is_read INTEGER NOT NULL DEFAULT 0,
      read_at TEXT,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS notifications (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER NOT NULL REFERENCES users(id),
      category TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      link_section TEXT NOT NULL DEFAULT 'dashboard',
      is_read INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS tasks (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      assignee_user_id INTEGER NOT NULL REFERENCES users(id),
      assignee_name TEXT NOT NULL,
      assignee_title TEXT NOT NULL,
      council_id INTEGER REFERENCES councils(id),
      unit_id INTEGER REFERENCES units(id),
      start_date TEXT NOT NULL,
      due_date TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'Yeni',
      created_by_id INTEGER NOT NULL REFERENCES users(id),
      created_by_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS archive_documents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      category TEXT NOT NULL,
      description TEXT NOT NULL DEFAULT '',
      doc_date TEXT NOT NULL,
      council_id INTEGER REFERENCES councils(id),
      unit_id INTEGER REFERENCES units(id),
      visibility TEXT NOT NULL DEFAULT 'all',
      is_archived INTEGER NOT NULL DEFAULT 0,
      uploader_id INTEGER NOT NULL REFERENCES users(id),
      uploader_name TEXT NOT NULL,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS high_council_logs (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      actor_id INTEGER REFERENCES users(id),
      actor_name TEXT NOT NULL,
      actor_username TEXT NOT NULL,
      actor_title TEXT NOT NULL,
      council_name TEXT NOT NULL DEFAULT 'Üst Yönetim',
      unit_name TEXT NOT NULL DEFAULT 'Merkez',
      action_type TEXT NOT NULL,
      event_date TEXT NOT NULL,
      event_time TEXT NOT NULL,
      description TEXT NOT NULL,
      related_entity_type TEXT,
      related_entity_id INTEGER,
      attachment_ids_json TEXT NOT NULL DEFAULT '[]',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );

    CREATE TABLE IF NOT EXISTS security_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      user_id INTEGER,
      username TEXT NOT NULL DEFAULT '',
      event_type TEXT NOT NULL,
      detail TEXT NOT NULL,
      ip_address TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  seedStructure();
}

function seedStructure() {
  const councilSeeds = [
    {
      slug: 'danismanlik-ve-rehberlik',
      name: 'Danışmanlık ve Rehberlik Kurulu',
      chair_role_title: 'Danışmanlık ve Rehberlik Kurulu Başkanı',
      description: 'Topluluk içi danışmanlık, rehberlik, astroloji ve ezoterik hizmet birimleri.',
    },
    {
      slug: 'yuksek-idare',
      name: 'Yüksek İdare Kurulu',
      chair_role_title: 'Yüksek İdare Kurulu Başkanı',
      description: 'Topluluk içi denetim, icra, tutanak ve idari uygunluk süreçleri.',
    },
    {
      slug: 'bilgi-ve-egitim',
      name: 'Bilgi ve Eğitim Kurulu',
      chair_role_title: 'Bilgi ve Eğitim Kurulu Başkanı',
      description: 'Akademi eğitimleri, kütüphane yayınları ve deste/yayın çalışmaları.',
    },
    {
      slug: 'ticari-faaliyetler-ve-uretim',
      name: 'Ticari Faaliyetler ve Üretim Kurulu',
      chair_role_title: 'Ticari Faaliyetler ve Üretim Kurulu Başkanı',
      description: 'Mağaza stoğu, satış operasyonları, reklam stratejileri ve bütçe yönetimi.',
    },
    {
      slug: 'koruma-ve-istihbarat',
      name: 'Koruma ve İstihbarat Kurulu',
      chair_role_title: 'Koruma ve İstihbarat Kurulu Başkanı',
      description: 'İç istihbarat, dış istihbarat, kriz yönetimi ve acil durum bildirileri.',
    },
  ];

  const insertCouncil = db.prepare(`
    INSERT OR IGNORE INTO councils (slug, name, chair_role_title, description)
    VALUES (@slug, @name, @chair_role_title, @description)
  `);

  for (const c of councilSeeds) {
    insertCouncil.run(c);
  }

  const getCouncilId = (slug: string): number => {
    const row = db.prepare('SELECT id FROM councils WHERE slug = ?').get(slug) as { id: number };
    return row.id;
  };

  const unitSeeds = [
    // I. Danışmanlık ve Rehberlik Kurulu
    {
      council_slug: 'danismanlik-ve-rehberlik',
      slug: 'the-witches-guides',
      name: 'The Witches Guides',
      head_role_title: 'The Witches Guides Birim Başkanı',
      panel_type: 'advisory',
      description: 'Rehberlik danışmanlık hizmetleri, randevu ve gelişme yönetimi.',
    },
    {
      council_slug: 'danismanlik-ve-rehberlik',
      slug: 'the-witches-magic',
      name: 'The Witches Magic',
      head_role_title: 'The Witches Magic Birim Başkanı',
      panel_type: 'advisory',
      description: 'Majikal çalışma danışmanlığı, hizmet satış ve randevu takibi.',
    },
    {
      council_slug: 'danismanlik-ve-rehberlik',
      slug: 'the-witches-esotericism',
      name: 'The Witches Esotericism',
      head_role_title: 'The Witches Esotericism Birim Başkanı',
      panel_type: 'advisory',
      description: 'Ezoterik danışmanlık ve özel çalışma kayıtları.',
    },
    {
      council_slug: 'danismanlik-ve-rehberlik',
      slug: 'the-witches-astrology',
      name: 'The Witches Astrology',
      head_role_title: 'The Witches Astrology Birim Başkanı',
      panel_type: 'advisory',
      description: 'Astrolojik analiz, harita yorumu ve randevu yönetimi.',
    },
    // II. Yüksek İdare Kurulu
    {
      council_slug: 'yuksek-idare',
      slug: 'denetim-birimi',
      name: 'Denetim Birimi',
      head_role_title: 'Denetim Birimi Başkanı',
      panel_type: 'audit',
      description: 'Kurumsal denetim raporları ve tutanak inceleme merkezi.',
    },
    {
      council_slug: 'yuksek-idare',
      slug: 'icra-birimi',
      name: 'İcra Birimi',
      head_role_title: 'İcra Birimi Başkanı',
      panel_type: 'executive_minutes',
      description: 'Denetim raporlarını yanıtlama ve ilişkili tutanak oluşturma merkezi.',
    },
    // III. Bilgi ve Eğitim Kurulu
    {
      council_slug: 'bilgi-ve-egitim',
      slug: 'the-witches-academy',
      name: 'The Witches Academy',
      head_role_title: 'The Witches Academy Birim Başkanı',
      panel_type: 'academy',
      description: 'Eğitim programları, müfredat gelişmeleri ve kayıt satışları.',
    },
    {
      council_slug: 'bilgi-ve-egitim',
      slug: 'the-witches-library',
      name: 'The Witches Library',
      head_role_title: 'The Witches Library Birim Başkanı',
      panel_type: 'library',
      description: 'Kütüphane yayınları, arşiv gelişmeleri ve eser satışları.',
    },
    {
      council_slug: 'bilgi-ve-egitim',
      slug: 'the-witches-deck',
      name: 'The Witches Deck',
      head_role_title: 'The Witches Deck Birim Başkanı',
      panel_type: 'deck',
      description: 'Özel deste üretimi, gelişmeler ve satış yönetimi.',
    },
    // IV. Ticari Faaliyetler ve Üretim Kurulu
    {
      council_slug: 'ticari-faaliyetler-ve-uretim',
      slug: 'the-witches-store',
      name: 'The Witches Store',
      head_role_title: 'The Witches Store Birim Başkanı',
      panel_type: 'store',
      description: 'Ürün stoğu, fiziki/dijital satışlar ve kargo operasyon takibi.',
    },
    {
      council_slug: 'ticari-faaliyetler-ve-uretim',
      slug: 'reklam-ve-kampanya',
      name: 'Reklam ve Kampanya Yönetim Birimi',
      head_role_title: 'Reklam ve Kampanya Yönetim Birimi Başkanı',
      panel_type: 'marketing',
      description: 'Aylık hedefler, kampanya stratejileri ve kurul/birim talimat gönderimi.',
    },
    {
      council_slug: 'ticari-faaliyetler-ve-uretim',
      slug: 'butce-ve-kaynak',
      name: 'Bütçe ve Kaynak Yönetim Birimi',
      head_role_title: 'Bütçe ve Kaynak Yönetim Birimi Başkanı',
      panel_type: 'budget',
      description: 'Aylık gelir/gider defteri, net bakiye ve denetimli revizyon kayıtları.',
    },
    // V. Koruma ve İstihbarat Kurulu
    {
      council_slug: 'koruma-ve-istihbarat',
      slug: 'ic-istihbarat',
      name: 'İç İstihbarat Birimi',
      head_role_title: 'İç İstihbarat Birimi Başkanı',
      panel_type: 'intel_internal',
      description: 'İç istihbarat raporlaması, kriz birimine aktarım ve talimat gönderimi.',
    },
    {
      council_slug: 'koruma-ve-istihbarat',
      slug: 'dis-istihbarat',
      name: 'Dış İstihbarat Birimi',
      head_role_title: 'Dış İstihbarat Birimi Başkanı',
      panel_type: 'intel_external',
      description: 'Dış istihbarat raporlaması, kriz birimine aktarım ve talimat gönderimi.',
    },
    {
      council_slug: 'koruma-ve-istihbarat',
      slug: 'guvenlik-ve-kriz',
      name: 'Güvenlik ve Kriz Yönetim Birimi',
      head_role_title: 'Güvenlik ve Kriz Yönetim Birimi Başkanı',
      panel_type: 'crisis',
      description: 'Gelen istihbarat raporları, gizli kriz raporları ve acil durum bildirisi yayını.',
    },
  ];

  const insertUnit = db.prepare(`
    INSERT OR IGNORE INTO units (council_id, slug, name, head_role_title, panel_type, description)
    VALUES (?, ?, ?, ?, ?, ?)
  `);

  for (const u of unitSeeds) {
    insertUnit.run(
      getCouncilId(u.council_slug),
      u.slug,
      u.name,
      u.head_role_title,
      u.panel_type,
      u.description
    );
  }

  // Seed system role definitions
  const insertRole = db.prepare(`
    INSERT OR IGNORE INTO role_definitions (role_key, title, scope, council_id, unit_id, permissions_json, is_system)
    VALUES (?, ?, ?, ?, ?, ?, 1)
  `);

  insertRole.run('queen', 'Cadıların Kraliçesi', 'top_executive', null, null, JSON.stringify(['*']));
  insertRole.run('prince', 'Prens', 'top_executive', null, null, JSON.stringify(['*']));
  insertRole.run('princess', 'Prenses', 'top_executive', null, null, JSON.stringify(['*']));
  insertRole.run(
    'high_council',
    'Yüksek Konsey',
    'high_council',
    null,
    null,
    JSON.stringify(['view_all', 'high_council_archive', 'export_reports'])
  );

  const councils = db.prepare('SELECT id, slug, chair_role_title FROM councils').all() as Array<{
    id: number;
    slug: string;
    chair_role_title: string;
  }>;
  for (const c of councils) {
    insertRole.run(
      `chair:${c.slug}`,
      c.chair_role_title,
      'council_chair',
      c.id,
      null,
      JSON.stringify(['council_manage', 'correspondence', 'directives', 'tasks'])
    );
  }

  const units = db.prepare('SELECT id, council_id, slug, head_role_title FROM units').all() as Array<{
    id: number;
    council_id: number;
    slug: string;
    head_role_title: string;
  }>;
  for (const u of units) {
    insertRole.run(
      `unit:${u.slug}`,
      u.head_role_title,
      'unit_head',
      u.council_id,
      u.id,
      JSON.stringify(['unit_manage', 'correspondence_to_chair'])
    );
  }
}
