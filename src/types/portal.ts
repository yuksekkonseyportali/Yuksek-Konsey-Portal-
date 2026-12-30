export type RoleScope =
  | 'top_executive'
  | 'high_council'
  | 'council_chair'
  | 'unit_head'
  | 'unit_member'
  | 'custom';

export interface Council {
  id: string;
  slug: string;
  name: string;
  chair_role_title: string;
  description: string;
  is_active: number;
  created_at: string;
}

export interface Unit {
  id: string;
  council_id: string;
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
  id: string;
  role_key: string;
  title: string;
  scope: RoleScope;
  council_id: string;
  unit_id: string;
  permissions: string[];
  is_system: number;
}

export interface PortalUser {
  id: string;
  uid: string;
  email: string;
  username: string;
  full_name: string;
  role_key: string;
  role_title: string;
  scope: RoleScope;
  council_id: string;
  council_name?: string;
  unit_id: string;
  unit_name?: string;
  unit_slug?: string;
  custom_title: string;
  province_code?: string;
  province_role?: '' | 'bas_il_temsilcilik_baskani' | 'il_baskani' | 'baskan_yardimcisi';
  permissions: string[];
  is_active: number;
  is_archived: number;
  last_login_at: string;
  created_at: string;
}

export interface DirectoryUser {
  id: string;
  uid: string;
  username: string;
  full_name: string;
  role_title: string;
  scope: RoleScope;
  council_id: string;
  unit_id: string;
  custom_title: string;
  is_active: number;
  is_archived: number;
}

export interface UserInvite {
  id: string;
  email: string;
  username: string;
  full_name: string;
  role_key: string;
  role_title: string;
  scope: RoleScope;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  unit_slug: string;
  custom_title: string;
  permissions: string[];
  seniority: '' | 'kidemli' | 'kidemsiz';
  is_active: number;
  consumed_uid: string;
  created_by_uid: string;
  created_at: string;
}

export interface FileAttachment {
  id: string;
  original_name: string;
  mime_type: string;
  size_bytes: number;
  chunk_count?: number;
  category: string;
  council_id?: string;
  council_name?: string;
  unit_id?: string;
  unit_name?: string;
  visibility?: string;
  uploader_uid?: string;
  is_archived?: number;
  created_at: string;
}

export interface DevelopmentRecord {
  id: string;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  title: string;
  description: string;
  body_text: string;
  event_date: string;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface InventoryItem {
  id: string;
  council_id: string;
  council_name?: string;
  unit_id: string;
  unit_name?: string;
  product_name: string;
  category: string;
  stock_quantity: number;
  unit_price: number;
  entry_date: string;
  description: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_by_uid: string;
  created_by_name: string;
  created_at: string;
}

export interface InventoryHistoryEntry {
  id: string;
  council_id: string;
  unit_id: string;
  inventory_id: string;
  product_name: string;
  change_amount: number;
  previous_qty: number;
  new_qty: number;
  reason: string;
  actor_uid: string;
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
  id: string;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  inventory_id: string;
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
  is_shipped: number;
  shipped_at: string;
  tracking_number: string;
  is_completed?: number;
  completed_at?: string;
  completed_by_name?: string;
  reminder_sent_at?: string;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  is_archived?: number;
  archived_by_name?: string;
  archived_at?: string;
  archive_reason?: string;
  created_at: string;
}

export interface AuditReportReply {
  id: string;
  council_id: string;
  report_id: string;
  author_uid: string;
  author_name: string;
  author_title: string;
  reply_text: string;
  created_at: string;
}

export interface AuditMinute {
  id: string;
  council_id: string;
  unit_id: string;
  report_id: string;
  report_title?: string;
  title: string;
  minute_date: string;
  body_text: string;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface AuditReport {
  id: string;
  council_id: string;
  council_name?: string;
  unit_id: string;
  unit_name?: string;
  title: string;
  report_date: string;
  description: string;
  body_text: string;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  replies: AuditReportReply[];
  minutes: AuditMinute[];
  created_at: string;
}

export interface MarketingGoalDispatch {
  id: string;
  target_type: 'person' | 'unit' | 'council';
  target_id: string;
  target_name: string;
  note: string;
  sent_by_uid: string;
  sent_by_name: string;
  sent_at: string;
}

export interface MarketingGoalItem {
  id: string;
  text: string;
  completed: boolean;
  start_date?: string;
  duration_label?: string;
  target_month?: string;
  assigned_council_id?: string;
  assigned_council_name?: string;
  assigned_unit_id?: string;
  assigned_unit_name?: string;
  transferred_months?: string[];
}

export interface MarketingGoal {
  id: string;
  council_id: string;
  unit_id: string;
  unit_name?: string;
  council_name?: string;
  goal_type?: 'yillik' | 'aylik';
  target_year?: string;
  period_month: string;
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
  sent_targets?: MarketingGoalDispatch[];
  author_uid: string;
  author_name: string;
  created_at: string;
}

export interface MarketingStrategy {
  id: string;
  council_id: string;
  unit_id: string;
  unit_name?: string;
  council_name?: string;
  title: string;
  description: string;
  campaign_date: string;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface FinancialRevision {
  id: string;
  entry_id: string;
  council_id: string;
  unit_id: string;
  previous_source_or_place: string;
  previous_category: string;
  previous_description: string;
  previous_amount: number;
  previous_date: string;
  editor_uid: string;
  editor_name: string;
  reason: string;
  created_at: string;
}

export interface FinancialEntry {
  id: string;
  council_id: string;
  unit_id: string;
  period_month: string;
  entry_type: 'gelir' | 'gider';
  source_or_place: string;
  category: string;
  description: string;
  amount: number;
  entry_date: string;
  related_council_id: string;
  related_council_name: string;
  related_unit_id: string;
  related_unit_name: string;
  related_province_code?: string;
  related_province_name?: string;
  source_type?: 'manual' | 'sale' | 'sale_refund' | 'province_event' | 'province_event_refund';
  source_id?: string;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  revisions: FinancialRevision[];
  created_at: string;
  updated_at: string;
}

export interface IntelligenceReport {
  id: string;
  council_id: string;
  source_unit_id: string;
  source_unit_name: string;
  title: string;
  report_date: string;
  body_text: string;
  sent_to_crisis_unit: number;
  sent_to_council_chair: number;
  is_private_to_crisis: number;
  author_uid: string;
  author_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface EmergencyBroadcast {
  id: string;
  title: string;
  body_text: string;
  sender_uid: string;
  sender_name: string;
  sender_title: string;
  status: 'aktif' | 'sona_erdi';
  attachment_ids?: string[];
  attachments: FileAttachment[];
  read_by_uids: string[];
  read_count?: number;
  is_read_by_me?: number;
  published_at: string;
  closed_at: string;
}

export interface DirectiveRecord {
  id: string;
  sender_uid: string;
  sender_name: string;
  sender_title: string;
  sender_unit_id?: string;
  sender_unit_name: string;
  target_type: 'council' | 'unit';
  target_council_id: string;
  target_council_name: string;
  target_unit_id: string;
  target_unit_name: string;
  title: string;
  body_text: string;
  is_read: number;
  read_at: string;
  read_by_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface CorrespondenceRecord {
  id: string;
  sender_uid: string;
  sender_name: string;
  sender_title: string;
  sender_council_id: string;
  sender_council_name: string;
  sender_unit_id: string;
  sender_unit_name: string;
  recipient_council_id: string;
  recipient_council_name: string;
  title: string;
  body_text: string;
  is_read: number;
  read_at: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface PortalNotification {
  id: string;
  user_uid: string;
  category:
    | 'talimat'
    | 'mesaj'
    | 'rapor_yanit'
    | 'acil'
    | 'gorev'
    | 'kargo'
    | 'duyuru'
    | 'gorev_cevabi'
    | 'randevu';
  title: string;
  body: string;
  link_section: string;
  is_read: number;
  created_at: string;
}

export interface TaskItem {
  id: string;
  text: string;
  selected?: boolean;
  completed: boolean;
  response_text: string;
  attachment_ids: string[];
  attachments?: FileAttachment[];
}

export interface TaskRecord {
  id: string;
  title: string;
  description: string;
  task_mode?: 'single' | 'multi';
  items?: TaskItem[];
  assignee_uid: string;
  assignee_name: string;
  assignee_title: string;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  start_date: string;
  due_date: string;
  status: 'Yeni' | 'Devam ediyor' | 'Tamamlandı' | 'Gecikti';
  response_text?: string;
  response_attachment_ids?: string[];
  response_attachments?: FileAttachment[];
  has_response?: number;
  submitted_at?: string;
  submitted_by_uid?: string;
  submitted_by_name?: string;
  created_by_uid: string;
  created_by_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface TaskResponseRecord {
  id: string;
  task_id: string;
  task_title: string;
  task_mode: 'single' | 'multi';
  responder_uid: string;
  responder_name: string;
  responder_title: string;
  task_creator_uid: string;
  task_creator_name: string;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  status_after: TaskRecord['status'];
  summary_note: string;
  items: TaskItem[];
  attachment_ids?: string[];
  attachments: FileAttachment[];
  submitted_at: string;
  created_at: string;
}

export interface ArchiveDocument {
  id: string;
  title: string;
  category: string;
  description: string;
  doc_date: string;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  visibility: 'all' | 'council' | 'unit' | 'executive';
  is_archived: number;
  archived_by_name?: string;
  archived_at?: string;
  archive_reason?: string;
  uploader_uid: string;
  uploader_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface HighCouncilLog {
  id: string;
  actor_uid: string;
  actor_name: string;
  actor_username: string;
  actor_title: string;
  council_name: string;
  unit_name: string;
  action_type: string;
  event_date: string;
  event_time: string;
  description: string;
  related_entity_type: string;
  related_entity_id: string;
  attachment_ids?: string[];
  attachments?: FileAttachment[];
  created_at: string;
}

export interface SecurityEventRecord {
  id: string;
  user_uid: string;
  username: string;
  event_type: string;
  detail: string;
  created_at: string;
}

export type RosterCategory =
  | 'top_executive'
  | 'high_council'
  | 'council_chair'
  | 'unit_head'
  | 'unit_member';

export interface RosterMember {
  id: string;
  linked_uid: string;
  role_category: RosterCategory;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  full_name: string;
  title: string;
  seniority: '' | 'kidemli' | 'kidemsiz';
  birth_date: string;
  phone: string;
  email: string;
  photo_file_id: string;
  notes: string;
  is_archived: number;
  archived_by_name?: string;
  archived_at?: string;
  archive_reason?: string;
  created_by_uid: string;
  created_at: string;
  updated_at: string;
}

export type ExamName =
  | 'Birim Başkanlığı Sınavı'
  | 'Birim Üyeliği Sınavı'
  | 'Kurul Başkanlığı Sınavı';

export interface ExamResult {
  id: string;
  exam_name: ExamName;
  candidate_first_name: string;
  candidate_last_name: string;
  candidate_phone: string;
  candidate_birth_date: string;
  target_council_id: string;
  target_council_name: string;
  target_unit_id: string;
  target_unit_name: string;
  session1_correct: number;
  session1_wrong: number;
  session2_correct: number;
  session2_wrong: number;
  notes: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  author_uid: string;
  author_name: string;
  is_archived: number;
  archived_by_name?: string;
  archived_at?: string;
  archive_reason?: string;
  source_app?: string;
  external_id?: string;
  exam_status?: '' | 'Giriş Yapıldı' | 'Devam Ediyor' | 'Tamamlandı' | 'Değerlendirildi' | 'Başarılı' | 'Başarısız';
  exam_date?: string;
  promoted_to_roster?: number;
  created_at: string;
}

export interface ExamActivityLog {
  id: string;
  source_app: string;
  external_id?: string;
  event_type: string;
  candidate_name?: string;
  exam_name?: string;
  detail: string;
  occurred_at: string;
  imported_by_uid: string;
  imported_by_name: string;
  created_at: string;
}

export interface PersonalNote {
  id: string;
  owner_uid: string;
  owner_name: string;
  owner_title: string;
  owner_scope: string;
  page_number: number;
  title: string;
  body_text: string;
  body_file_id?: string;
  attachment_ids: string[];
  attachments: FileAttachment[];
  shared_with_uids: string[];
  shared_with_names: string[];
  last_edited_by_name?: string;
  is_archived: number;
  created_at: string;
  updated_at: string;
}

export type TaskPoolPriority = 'Normal' | 'Öncelikli' | 'Acil';
export type TaskPoolStatus = 'havuzda' | 'atandi' | 'arsivlendi';

export interface TaskPoolItem {
  id: string;
  council_id: string;
  council_name: string;
  unit_id: string;
  unit_name: string;
  title: string;
  description: string;
  priority: TaskPoolPriority;
  sort_order: number;
  status: TaskPoolStatus;
  assigned_count: number;
  last_assigned_at: string;
  last_assigned_to_name: string;
  last_task_id: string;
  created_by_uid: string;
  created_by_name: string;
  created_by_title: string;
  created_at: string;
  updated_at: string;
}

export type ProvinceOrgStatus = 'aktif' | 'kurulum' | 'pasif';
export type ProvinceOrgDesignation = 'standart' | 'bas_il_merkez' | 'bas_il_temsilcilik';

export interface ProvinceOrganization {
  id: string; // 'il_01'..'il_81'
  province_code: string;
  province_name: string;
  region: string;
  status: ProvinceOrgStatus;
  designation?: ProvinceOrgDesignation;
  address_note: string;
  contact_note: string;
  notes: string;
  updated_by_uid: string;
  updated_by_name: string;
  updated_at: string;
}

export type ProvinceMemberRole =
  | 'bas_il_temsilcilik_baskani'
  | 'il_baskani'
  | 'baskan_yardimcisi'
  | 'sorumlu'
  | 'teskilat_uyesi';

export interface ProvinceMember {
  id: string;
  province_code: string;
  province_name: string;
  role_type: ProvinceMemberRole;
  full_name: string;
  title: string;
  phone: string;
  email: string;
  linked_uid: string;
  notes: string;
  is_archived: number;
  archived_by_name?: string;
  archived_at?: string;
  created_by_uid: string;
  created_by_name: string;
  created_at: string;
  updated_at: string;
}

export type ProvinceEventStatus = 'Planlandı' | 'Yayınlandı' | 'Tamamlandı' | 'İptal';

export interface ProvinceEvent {
  id: string;
  title: string;
  topic: string;
  description: string;
  event_date: string;
  event_time: string;
  location_detail: string;
  province_codes: string[];
  province_names: string[];
  origin_province_code: string;
  origin_province_name: string;
  fee_amount: number;
  fee_notes: string;
  status: ProvinceEventStatus;
  is_sent: number;
  sent_at: string;
  sent_by_name: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  is_archived: number;
  archived_by_name?: string;
  archived_at?: string;
  author_uid: string;
  author_name: string;
  created_at: string;
  updated_at: string;
}

export interface AssistantProfile {
  uid: string;
  assistant_name: string;
  voice_name: string;
  persona_style?: string;
  owner_name?: string;
  owner_title?: string;
  updated_at: string;
}

export interface AssistantThread {
  id: string;
  owner_uid: string;
  owner_name: string;
  owner_title?: string;
  owner_scope?: string;
  title: string;
  mode: 'text' | 'voice' | 'video';
  is_archived: number;
  message_count: number;
  last_message_preview?: string;
  created_at: string;
  updated_at: string;
}

export interface AssistantToolAction {
  name: string;
  summary: string;
  ok: boolean;
}

export interface AssistantMessage {
  id: string;
  thread_id: string;
  owner_uid: string;
  role: 'user' | 'assistant' | 'system_tool';
  content_text: string;
  input_mode: 'text' | 'voice_dictation' | 'voice_live' | 'video_live';
  attachment_ids?: string[];
  attachments: FileAttachment[];
  tool_actions?: AssistantToolAction[];
  created_at: string;
}

export interface HighCouncilRoomMember {
  uid: string;
  full_name: string;
  role_title: string;
  added_by_uid: string;
  added_by_name: string;
  is_active: number;
  created_at: string;
  updated_at: string;
}

export interface HighCouncilRoomMessage {
  id: string;
  sender_uid: string;
  sender_name: string;
  sender_title: string;
  content_text: string;
  message_type: 'text' | 'meeting_event' | 'attachment';
  meeting_id?: string;
  attachment_ids?: string[];
  attachments: FileAttachment[];
  created_at: string;
}

export interface HighCouncilMeeting {
  id: string;
  title: string;
  period_month: string; // YYYY-MM
  status: 'active' | 'ended';
  started_by_uid: string;
  started_by_name: string;
  started_at: string;
  ended_at: string;
  duration_sec: number;
  participant_names: string[];
  audio_attachment_ids: string[];
  audio_attachments?: FileAttachment[];
  transcript_count: number;
  summary_notes: string;
  created_at: string;
  updated_at: string;
}

export interface HighCouncilTranscriptEntry {
  id: string;
  meeting_id: string;
  speaker_uid: string;
  speaker_name: string;
  speaker_title: string;
  spoken_text: string;
  source: 'auto_stt' | 'manual_note';
  timestamp_label: string;
  created_at: string;
}

export interface MeetingReportNumericTarget {
  metric: string;
  target_value: string;
  owner: string;
  timeframe: string;
  context: string;
}

export interface MeetingReportTopic {
  heading: string;
  summary: string;
  key_points: string[];
}

export interface MeetingReportDeadline {
  date_or_period: string;
  event: string;
  responsible: string;
}

export interface MeetingReportGoal {
  title: string;
  detail: string;
  target_date: string;
  owner: string;
}

export interface MeetingReportTodo {
  item: string;
  priority: 'Yüksek' | 'Orta' | 'Düşük';
  due_date: string;
  owner: string;
}

export interface MeetingReportTask {
  assignee: string;
  task: string;
  due_date: string;
  note: string;
}

export interface MeetingAiReport {
  executive_summary: string;
  topic_summaries: MeetingReportTopic[];
  key_decisions: string[];
  numeric_targets: MeetingReportNumericTarget[];
  goals: MeetingReportGoal[];
  todos: MeetingReportTodo[];
  assigned_tasks: MeetingReportTask[];
  deadlines_and_followups: MeetingReportDeadline[];
  open_questions: string[];
  formatted_summary_text: string;
}

