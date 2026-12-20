# ReadSpace Firestore Security Specification

## Data Invariants
1. **Default Deny**: Any unmatched path is denied for reads and writes.
2. **Catalog Integrity (`/titles/{titleId}`)**:
   - Readable publicly (`get`, `list`) only for records matching expected title shape.
   - Creatable only by verified signed-in users (`email_verified == true`), with `created_by == request.auth.uid` and `created_at == request.time`.
   - `cover_url` must be null or a valid `http(s)://` URL (`<= 1000` chars). `genres` must be a list of `<= 15` items.
   - Catalog records are append-only via client (`update` and `delete` denied).
3. **Profile Privacy (`/profiles/{userId}`)**:
   - No PII (`email`, `phone`, `address`) stored in `/profiles`.
   - Strictly owner-only `get`, `create`, and `update` (`request.auth.uid == userId`). `list` and `delete` denied.
   - Immutable `id` and `created_at`; `update` restricted to `['username', 'avatar_url', 'bio']`.
4. **Library Ownership (`/user_library/{entryId}`)**:
   - Deterministic ID `{user_id}_{title_id}` enforces uniqueness per user and title.
   - Strictly owner-only `get`, `list`, `create`, `update`, and `delete` (`resource.data.user_id == request.auth.uid`).
   - `create` verifies parent title exists via `exists(/databases/$(database)/documents/titles/$(incoming().title_id))`.
   - `update` keeps `user_id` and `title_id` immutable, requires `updated_at == request.time`, and restricts modified keys to `['reading_status', 'current_chapter', 'total_chapters', 'updated_at']`.
   - `current_chapter` is an integer `>= 0` and `<= 100000`.

## Dirty Dozen Adversarial Payloads (All Must Fail)
1. Unauthenticated insert into `/titles/{id}` -> DENIED (`request.auth == null`).
2. Unverified-email insert into `/titles/{id}` -> DENIED (`email_verified != true`).
3. Spoofed `created_by` on `/titles/{id}` -> DENIED (`created_by != request.auth.uid`).
4. Shadow field (`isAdmin: true`) injected on `/titles/{id}` -> DENIED (`hasOnly` check).
5. `javascript:` URI passed in `cover_url` -> DENIED (`pattern '^https?://.+'`).
6. Oversized `title` (500 chars) or `genres` list (20 items) -> DENIED (`.size()` checks).
7. Reading another user's `/profiles/{otherUid}` -> DENIED (`auth.uid != userId`).
8. Mutating `id` or `created_at` on `/profiles/{uid}` -> DENIED (immutable + `affectedKeys().hasOnly`).
9. Listing all `/user_library` documents without `where('user_id', '==', uid)` -> DENIED (`resource.data.user_id == request.auth.uid`).
10. Creating `/user_library/{uid}_{fakeTitleId}` pointing to nonexistent title -> DENIED (`exists(...)`).
11. Creating `/user_library/{wrongDocId}` mismatched with `{user_id}_{title_id}` -> DENIED.
12. Negative `current_chapter: -5` or client-forged `updated_at` timestamp -> DENIED.
