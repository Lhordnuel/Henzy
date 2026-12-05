# Henzy Firestore Security Specification

## 1. Data Invariants
1. Every document in `/users/{userId}` and its subcollections (`state`, `trades`, `drafts`, `audit_logs`) belongs strictly to a single verified Firebase Auth user (`request.auth.uid == userId` and `request.auth.token.email_verified == true`).
2. Subcollection access always verifies the parent `/users/{userId}` document exists and matches `uid == request.auth.uid` (Master Gate).
3. All document IDs (`userId`, `docId`, `tradeId`, `draftId`, `logId`) match `^[a-zA-Z0-9_\-]+$` with length `1..128`.
4. All creation and update timestamps (`createdAt`, `updatedAt`) must equal `request.time` (server timestamps), and `createdAt` and `uid` are immutable after creation.
5. No user may list `/users` (no blanket reads of user PII/emails/wallets).

## 2. The "Dirty Dozen" Adversarial Payloads
1. Unauthenticated read of `/users/userA` -> `PERMISSION_DENIED`.
2. Unverified email user (`email_verified: false`) writing `/users/userA` -> `PERMISSION_DENIED`.
3. User B attempting `get` or `update` on `/users/userA` -> `PERMISSION_DENIED`.
4. User A attempting `list` on `/users` collection -> `PERMISSION_DENIED`.
5. Shadow field injection (`isAdmin: true`) on `/users/userA` create -> `PERMISSION_DENIED`.
6. Shadow field injection (`extra: "hack"`) on `/users/userA/state/mandate` update -> `PERMISSION_DENIED`.
7. Identity spoofing (`uid: "userB"`) inside `/users/userA/trades/t1` -> `PERMISSION_DENIED`.
8. Oversized ID injection (`1500`-char `tradeId`) -> `PERMISSION_DENIED`.
9. Client-forged `createdAt` timestamp not equal to `request.time` -> `PERMISSION_DENIED`.
10. Mutating immutable `createdAt` or `uid` on `/users/userA` update -> `PERMISSION_DENIED`.
11. Unbounded `voiceNotes` array (> 5 elements or non-string item) on `/users/userA/drafts/d1` -> `PERMISSION_DENIED`.
12. Query scraping `list` on `/users/userA/trades` by User B -> `PERMISSION_DENIED`.
