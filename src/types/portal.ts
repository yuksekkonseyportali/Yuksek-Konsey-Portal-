export type RoleScope =
  | 'top_executive'
  | 'high_council'
  | 'council_chair'
  | 'unit_head'
  | 'custom';

export interface Council {
  id: number;
  slug: string;
  name: string;
  chair_role_title: string;
  description: string;
  is_active: number;
  created_at: string;
}

export interface Unit {
  id: number;
  council_id: number;
  council_name?: string;
  slug: string;
  name: string;
  head_role_title: string;
  panel_type: string;
  description: string;
  is_active: number;
  created_at: string;
}

export interface RoleDefinition {
  id: number;
  role_key: string;
  title: string;
  scope: RoleScope;
  council_id: number | null;
  unit_id: number | null;
  permissions: string[];
  is_system: number;
}

export interface PortalUser {
  id: number;
  username: string;
  full_name: string;
  role_key: string;
  role_title: string;
  scope: RoleScope;
  council_id: number | null;
  council_name?: string | null;
  unit_id: number | null;
  unit_name?: string | null;
  unit_slug?: string | null;
  custom_title: string;
  permissions: string[];
  is_active: number;
  is_archived: number;
  must_change_password: number;
  has_active_session?: number;
  last_login_at: string | null;
  created_at: string;
}

export interface FileAttachment {
  id: number;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  category: string;
  created_at: string;
}

export interface DevelopmentRecord {
  id: number;
  council_id: number;
  council_name: string;
  unit_id: number;
  unit_name: string;
  title: string;
  description: string;
  body_text: string;
  event_date: string;
  author_id: number;
  author_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface InventoryItem {
  id: number;
  unit_id: number;
  product_name: string;
  category: string;
  stock_quantity: number;
  unit_price: number;
  entry_date: string;
  description: string;
  attachments: FileAttachment[];
  created_by_name: string;
  created_at: string;
}

export interface InventoryHistoryEntry {
  id: number;
  inventory_id: number;
  product_name: string;
  change_amount: number;
  previous_qty: number;
  new_qty: number;
  reason: string;
  actor_name: string;
  created_at: string;
}

export type ShippingStatus =
  | 'Yeni sipariş'
  | 'Hazırlanıyor'
  | 'Kargo bekliyor'
  | 'Kargoya verildi'
  | 'Tamamlandı';

export interface SaleRecord {
  id: number;
  council_id: number;
  council_name: string;
  unit_id: number;
  unit_name: string;
  inventory_id: number | null;
  item_name: string;
  quantity: number;
  customer_name: string;
  customer_info: string;
  listed_price: number;
  amount_received: number;
  sale_date: string;
  appointment_date: string | null;
  description: string;
  product_type: 'fiziki' | 'dijital' | 'hizmet';
  ship_due_date: string | null;
  shipping_status: ShippingStatus | null;
  is_shipped: number;
  shipped_at: string | null;
  tracking_number: string | null;
  author_id: number;
  author_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface AuditReportReply {
  id: number;
  report_id: number;
  author_name: string;
  author_title: string;
  reply_text: string;
  created_at: string;
}

export interface AuditMinute {
  id: number;
  report_id: number;
  report_title?: string;
  title: string;
  minute_date: string;
  body_text: string;
  author_id: number;
  author_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface AuditReport {
  id: number;
  council_id: number;
  unit_id: number;
  title: string;
  report_date: string;
  description: string;
  body_text: string;
  author_id: number;
  author_name: string;
  attachments: FileAttachment[];
  replies: AuditReportReply[];
  minutes: AuditMinute[];
  created_at: string;
}

export interface MarketingGoal {
  id: number;
  unit_id: number;
  period_month: string;
  title: string;
  description: string;
  target_date: string;
  status: string;
  completion_rate: number;
  author_name: string;
  created_at: string;
}

export interface MarketingStrategy {
  id: number;
  unit_id: number;
  title: string;
  description: string;
  campaign_date: string;
  author_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface FinancialRevision {
  id: number;
  entry_id: number;
  previous_source_or_place: string;
  previous_category: string;
  previous_description: string;
  previous_amount: number;
  previous_date: string;
  editor_name: string;
  reason: string;
  created_at: string;
}

export interface FinancialEntry {
  id: number;
  period_month: string;
  entry_type: 'gelir' | 'gider';
  source_or_place: string;
  category: string;
  description: string;
  amount: number;
  entry_date: string;
  related_council_id: number | null;
  related_council_name: string | null;
  related_unit_id: number | null;
  related_unit_name: string | null;
  author_id: number;
  author_name: string;
  attachments: FileAttachment[];
  revisions: FinancialRevision[];
  created_at: string;
  updated_at: string;
}

export interface IntelligenceReport {
  id: number;
  source_unit_id: number;
  source_unit_name: string;
  title: string;
  report_date: string;
  body_text: string;
  sent_to_crisis_unit: number;
  sent_to_council_chair: number;
  is_private_to_crisis: number;
  author_id: number;
  author_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface EmergencyBroadcast {
  id: number;
  title: string;
  body_text: string;
  sender_id: number;
  sender_name: string;
  sender_title: string;
  status: 'aktif' | 'sona_erdi';
  attachments: FileAttachment[];
  read_count?: number;
  is_read_by_me?: number;
  published_at: string;
  closed_at: string | null;
}

export interface DirectiveRecord {
  id: number;
  sender_id: number;
  sender_name: string;
  sender_title: string;
  sender_unit_name: string | null;
  target_type: 'council' | 'unit';
  target_council_id: number | null;
  target_council_name: string | null;
  target_unit_id: number | null;
  target_unit_name: string | null;
  title: string;
  body_text: string;
  is_read: number;
  read_at: string | null;
  read_by_name: string | null;
  attachments: FileAttachment[];
  created_at: string;
}

export interface CorrespondenceRecord {
  id: number;
  sender_id: number;
  sender_name: string;
  sender_title: string;
  sender_council_id: number | null;
  sender_council_name: string | null;
  sender_unit_id: number | null;
  sender_unit_name: string | null;
  recipient_council_id: number;
  recipient_council_name: string;
  title: string;
  body_text: string;
  is_read: number;
  read_at: string | null;
  attachments: FileAttachment[];
  created_at: string;
}

export interface PortalNotification {
  id: number;
  user_id: number;
  category:
    | 'talimat'
    | 'mesaj'
    | 'rapor_yanit'
    | 'acil'
    | 'gorev'
    | 'kargo'
    | 'duyuru';
  title: string;
  body: string;
  link_section: string;
  is_read: number;
  created_at: string;
}

export interface TaskRecord {
  id: number;
  title: string;
  description: string;
  assignee_user_id: number;
  assignee_name: string;
  assignee_title: string;
  council_id: number | null;
  council_name: string | null;
  unit_id: number | null;
  unit_name: string | null;
  start_date: string;
  due_date: string;
  status: 'Yeni' | 'Devam ediyor' | 'Tamamlandı' | 'Gecikti';
  created_by_id: number;
  created_by_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface ArchiveDocument {
  id: number;
  title: string;
  category: string;
  description: string;
  doc_date: string;
  council_id: number | null;
  council_name: string | null;
  unit_id: number | null;
  unit_name: string | null;
  visibility: 'all' | 'council' | 'unit' | 'executive';
  is_archived: number;
  uploader_id: number;
  uploader_name: string;
  attachments: FileAttachment[];
  created_at: string;
}

export interface HighCouncilLog {
  id: number;
  actor_id: number | null;
  actor_name: string;
  actor_username: string;
  actor_title: string;
  council_name: string;
  unit_name: string;
  action_type: string;
  event_date: string;
  event_time: string;
  description: string;
  related_entity_type: string | null;
  related_entity_id: number | null;
  attachment_ids_json: string;
  attachments?: FileAttachment[];
  created_at: string;
}

export interface PasswordResetRequest {
  id: number;
  username: string;
  note: string;
  status: 'bekliyor' | 'tamamlandi' | 'reddedildi';
  resolved_by_name: string | null;
  created_at: string;
  resolved_at: string | null;
}
