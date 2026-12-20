# Security Specification — نرد شاهانه (Firestore Rules)

## 1. Data Invariants
1. **Profiles (`/profiles/{uid}`)**:
   - Document ID `{uid}` MUST equal `request.auth.uid` on create/update and match `incoming().uid`.
   - Contains NO PII (`email`, `phone`, `address` forbidden by strict `hasOnly`).
   - Only verified authenticated users (`request.auth.token.email_verified == true`) can write their own profile.
   - `createdAt` is immutable and equals `request.time` on create; `updatedAt` equals `request.time` on create/update.
   - `gamesPlayed == wins + losses`, `rating` bounded in `[100, 4000]`.
2. **Game Rooms (`/rooms/{roomId}`)**:
   - `{roomId}` matches `^[A-Z0-9\\-]+$` (4..16 chars) and equals `incoming().roomCode`.
   - On create: `whiteUid == request.auth.uid`, `blackUid == ""`, `lobbyState` is `'public_waiting'` or `'private_waiting'`, `createdAt == request.time`, `updatedAt == request.time`, `points.size() == 24`.
   - `allow get` only permitted for participants (`whiteUid` or `blackUid`) OR waiting rooms (`public_waiting` / `private_waiting`) so completed/active private rooms cannot be inspected by outsiders.
   - `allow list` only permitted where `existing().lobbyState == 'public_waiting'` OR caller is `whiteUid` or `blackUid`.
   - Updates are strictly partitioned into explicit named Actions (`joinRoom`, `updateGameState`, `cancelWaitingRoom` via delete) with exact `affectedKeys().hasOnly(...)` allowlists.
   - Terminal State Lock: Once `existing().lobbyState == 'finished'`, NO further updates are allowed.
   - Immutable fields (`roomCode`, `isPublic`, `targetScore`, `useDoublingCube`, `whiteUid`, `createdAt`) cannot be altered after creation.
3. **Room Messages (`/rooms/{roomId}/messages/{messageId}`)**:
   - Master Gate: Parent room `/rooms/{roomId}` MUST exist and caller MUST be `whiteUid` or `blackUid` of that room.
   - Messages are append-only (`allow update, delete: if false`), `senderUid == request.auth.uid`, `text.size() <= 160`, `createdAt == request.time`.

## 2. The "Dirty Dozen" Adversarial Payloads (Must Return PERMISSION_DENIED)
1. **Shadow Field Injection on Profile Create**: Creating `/profiles/uidA` with extra key `isAdmin: true`.
2. **Identity Spoofing on Profile Create**: User `uidA` attempting to create `/profiles/uidB` with `uid: "uidB"`.
3. **Unverified Email Write**: Auth token with `email_verified: false` attempting to create a room or profile.
4. **Profile Rating Overflow**: Updating `/profiles/uidA` with `rating: 999999`.
5. **Client-Forged Timestamp**: Creating `/rooms/ABC123` with `createdAt` set to a past client timestamp instead of `request.time`.
6. **ID Poisoning**: Creating `/rooms/` with a 500-character document ID containing special characters.
7. **Unauthorized Room Join Hijack**: Third user `uidC` attempting to overwrite `blackUid` on a room that is already `lobbyState == 'playing'`.
8. **Immutable Setting Tampering**: Participant modifying `targetScore` or `whiteUid` during a gameplay update.
9. **Terminal State Mutation**: Participant attempting to change `matchWinner` or `scoreWhite` after `existing().lobbyState == 'finished'`.
10. **Board Array Poisoning**: Updating `points` with a 100-element array or non-number first element.
11. **Chat Outsider Intrusion**: User `uidC` (not `whiteUid` or `blackUid`) reading or creating `/rooms/ABC123/messages/msg1`.
12. **Chat Oversized Text Payload**: Participant sending a chat message with `text` length > 160 characters or updating an existing message.
