# Security Specification & Threat Model — THE WITCHES COMMUNITY PORTAL

## 1. Data Invariants
1. **Default-Deny Baseline**: Every path in `/databases/{database}/documents` is denied by default (`match /{document=**} { allow read, write: if false; }`). Every collection defined in `firebase-blueprint.json` has an explicit match block.
2. **Verified Identity**: All authenticated operations require `request.auth != null && request.auth.token.email_verified == true`.
3. **Zero Hard-Deletes**: No document in any collection may ever be permanently deleted via client SDK (`allow delete: if false;`). Soft-deletes set `is_archived: 1` with immutable attribution (`archived_by_name`, `archived_at`, `archive_reason`) and append an audit entry to `high_council_logs`.
4. **No Self-Assigned Roles**:
   - Only the bootstrapped owner (`z.pantheas@gmail.com`) or first bootstrap when `/portal_meta/bootstrap` does not exist may initialize `scope == 'top_executive'`.
   - All other accounts must match an active, unconsumed `/invites/{inviteId}` document keyed by their verified email (`invite.email.lower() == request.auth.token.email.lower()`) and must copy `role_key`, `role_title`, `scope`, `council_id`, `unit_id`, `custom_title`, and `permissions` verbatim from the invite.
   - Regular users updating their own `/users/{uid}` profile may only update `last_login_at` and never RBAC fields (`role_key`, `scope`, `council_id`, `unit_id`, `is_active`, `is_archived`).
5. **Strict RBAC Tiering**:
   - **Yönetim Kadrosu (`/roster_members`)**: Strictly `top_executive` ONLY (`read` and `write`). Even `high_council` cannot read or list personal roster PII/photos.
   - **Sınav Sonuçları (`/exam_results`)**: Strictly `top_executive` and `Yüksek İdare Kurulu` (`council_id == 'yuksek-idare'` or `unit_slug in ['denetim-birimi', 'icra-birimi']`).
   - **PII Isolation**: Email addresses live only in `/users`, `/invites`, and `/roster_members`. Task assignment and messaging dropdowns use non-PII `/directory`.
   - **Unit/Council Scoping**: Unit workspaces (`developments`, `sales`, `inventory_items`, `marketing_*`, `financial_entries`, `intelligence_reports`) enforce `isUnitMember` on reads and `canEditUnit` on creates/updates.
6. **Temporal Integrity & Immortality**: `created_at` (and `published_at` for emergencies) must equal `request.time` on `create`, and `created_at == existing().created_at` on `update`. Author/creator UID fields (`author_uid`, `uploader_uid`, `sender_uid`, `created_by_uid`, `actor_uid`) must equal `request.auth.uid` on `create` and remain immutable on `update`.
7. **Immutable Logs & Revisions**: `high_council_logs`, `security_events`, `inventory_history`, `financial_revisions`, `audit_report_replies`, and `file_chunks` are append-only (`allow update, delete: if false;`).
8. **Size & Schema Guardrails**: All document IDs match `^[a-zA-Z0-9_\\-]+$` (max 128 chars). Every string enforces `.size() <= MAX`. Every array enforces `.size() <= MAX` and checks element 0 type/size when non-empty. Every `create` enforces `hasAll` + `hasOnly`; every `update` wraps `isValid[Entity](incoming())` and restricts changed fields via `affectedKeys().hasOnly(...)`.

---

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return `PERMISSION_DENIED`)

1. **Privilege Escalation on User Registration**: Uninvited user attempts `create` on `/users/{uid}` with `scope: "top_executive"`, `role_key: "queen"`.
2. **Ghost / Shadow Field Injection**: Active user attempts `create` on `/developments/{id}` with all valid required fields plus `"isApprovedByQueen": true`.
3. **Hard-Delete Attempt**: Top executive or record owner attempts `deleteDoc()` on `/archive_documents/{docId}` or `/high_council_logs/{logId}`.
4. **Top-Executive-Only Roster Leak**: High Council (`high_council`) or Unit Head attempts `getDoc()` or `getDocs()` on `/roster_members` containing PII/photos.
5. **Exam Results Leak to Unrelated Council**: `ticari-faaliyetler-ve-uretim` Council Chair or `the-witches-store` Unit Head attempts `getDocs()` on `/exam_results`.
6. **Spoofed Author / Actor UID**: Unit Head attempts `create` on `/developments/{id}` or `/high_council_logs/{id}` with `author_uid` / `actor_uid` set to another user's UID.
7. **Client-Spoofed Timestamp**: User attempts `create` on `/audit_reports/{id}` passing a backdated JavaScript Date/Timestamp instead of `serverTimestamp()` (`request.time`).
8. **ID Poisoning / Resource Exhaustion**: User attempts `create` on `/tasks/{badId}` with a 300-character ID or invalid characters (`../../etc/passwd`).
9. **Cross-Unit Write Tampering**: Unit Head of `the-witches-guides` attempts `create` on `/sales/{id}` belonging to `the-witches-store`.
10. **Immutable Log Tampering**: Active user or admin attempts `update` on `/high_council_logs/{logId}` or `/financial_revisions/{revId}` to alter historical records.
11. **Unverified Email Admin Spoof**: Caller presents `email: "z.pantheas@gmail.com"` with `email_verified: false` attempting to read `/roster_members` or write `/invites`.
12. **Blanket Query Scraping on Notifications**: User queries `/notifications` without `where('user_uid', '==', uid)` or attempts to read another user's notification document.
