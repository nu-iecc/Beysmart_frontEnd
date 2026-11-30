# Project Shield V2 Guest Access mobile integration

See the [implementation and validation plan](GUEST_ACCESS_IMPLEMENTATION_PLAN.md).

This contract applies to firmware with **Owner-controlled Guest Unlock**. An enabled Guest may request Unlock repeatedly. Access stays active in firmware until an authenticated Owner Disable or Revoke commits. The lock does not enforce the mobile schedule. This feature requires physical hardware validation before release.

## Owner provisioning and revocation

1. Connect with LE Secure Connections Just Works. Read ProtocolInfo and match the trusted persistent 16-byte Lock ID. Enable AuthTx indications.
2. Authenticate the finalized Owner using the normal V2 Owner challenge-response, role `02`, mode `00`, with action, transaction counter and receipt mode zero. Verify the encrypted kind `13` Auth Result before sending privileged commands.
3. Enable SecureTx indications. Generate a unique nonzero 16-byte Guest ID and independent 32-byte Guest key with the OS CSPRNG. Send `0101` and verify success before sharing. An existing ID, including a revoked ID, cannot be provisioned again.
4. Share the Lock ID, Guest ID, key and key version using a recipient-authenticated encrypted app channel. A QR or deep link may carry an opaque redemption reference or recipient-encrypted envelope. A raw key belongs only in protected storage and the encrypted provisioning payload. Invitation transport and redemption are app-level.
5. To disable or revoke, obtain the current record revision with `0108`, then issue `0102` or `0103` with that revision. Verify the authenticated success reply. Disable sets enabled to zero. Revoke also destroys the key and leaves a tombstone. Both block future Guest proofs and lookup after commit. There is no Enable command.

Owner commands use SecureRx kind `10`, direction 0, role `02`, sentinel reference, and the per-direction authenticated sequence. SecureTx responses use kind `11`, direction 1 and reference the request sequence. The first application request sequence is 0 and the first response sequence is 1 after authentication. All multibyte integers are unsigned big-endian. Errors contain one plaintext result byte (73 bytes on wire).

| Opcode | Request plaintext, in order | Success plaintext | Wire bytes request / success |
| --- | --- | --- | --- |
| `0101 ADD_GUEST` | guest_id16, key32, reserved:u8=`00`, key_version:BE32=1 | `00`, revision:BE32=1 | 125 / 77 |
| `0102 DISABLE_USER` | role:u8=`01`, guest_id16, expected_revision:BE32 | `00`, new_revision:BE32 | 93 / 77 |
| `0103 REVOKE_USER` | same as Disable | `00`, new_revision:BE32 | 93 / 77 |
| `0105 ROTATE_GUEST` | role:u8=`01`, guest_id16, new_key32, current_version:BE32, next_version:BE32, expected_revision:BE32 | `00`, new_version:BE32, new_revision:BE32 | 133 / 81 |
| `0107 LIST_USERS` | cursor:BE16 (0–15) | `00`, cursor_echo:BE16, next_cursor:BE16 (`FFFF` end), occupied_total:BE16, count:u8, entries | 74 / 80–185 |
| `0108 USER_STATUS` | role:u8=`01`, guest_id16 | `00`, entry35 | 89 / 108 |

Entry35 offsets: role `0:1`, ID `1:16`, version `17:4`, revision `21:4`, enabled `25:1`, reserved zero `26:1`, last accepted transaction counter `27:8`. The Owner App can use this counter to help a Guest recover lost local cursor state. The entry exposes disabled for both a disabled live record and a revoked tombstone. The app can distinguish them using its authenticated lifecycle outcomes. Rotation invalidates the prior key and preserves enabled state and counter.

The 53-byte Add payload and store record sizes are retained for compatibility. Current firmware ignores legacy values at Add byte 48. New apps send zero. Legacy enabled records remain eligible, including records with zero in the legacy byte. Existing disabled and revoked records retain their state. Earlier firmware may reject zero at Add byte 48 and report BUSY on Guest Unlock. Roll out the Guest app and compatible firmware together. The existing ProtocolInfo bytes do not advertise this feature, so use trusted deployment metadata to identify compatible firmware. [Owner admin](../../components/app/src/AccessV2Admin_Prog.c#L11) · [Storage compatibility](../../components/app/src/AccessV2Store_Prog.c#L35)

### Mobile schedule and revocation state

| UI state | Meaning |
| --- | --- |
| Scheduled | Owner App holds a schedule. Firmware has no clock-based rule for the Guest. Provisioning an enabled Guest grants access immediately, so provision at the intended start if early access is unacceptable. |
| Revocation pending | The end time arrived or the Owner requested revocation. The lock may still accept the Guest. An offline app or a stale invitation cannot enforce access removal. |
| Revocation confirmed | An authenticated Owner Disable/Revoke success reply confirms application to the lock. If a reply is lost, keep the request pending until authenticated Owner readback confirms the access is disabled. The shared disabled metadata alone cannot prove that the key was erased. |

BLE-only locks require local Owner connectivity. Remote revocation would require a connected gateway or another authorized transport capable of issuing the existing authenticated Owner command. The firmware does not provide a remote gateway API. A revoked Guest sees generic authentication failure; the lock removed the key and cannot authenticate a Guest-specific revoked result.

**Race policy.** A committed Disable/Revoke wins against any subsequent proof or operation acceptance. The security worker serializes acceptance and Owner commits. If Unlock has already been dispatched, it runs to the existing safe terminal point. Revocation never stops motor movement. A revoked Guest cannot authenticate a completion lookup, even for its last accepted action. On the single BLE connection, the Owner normally connects after the Guest disconnects.

## GATT and Guest protocol

Service UUID `7a1d0000-6d8f-4b9c-a3e1-505348563200`. Characteristic prefixes `7a1d0001` ProtocolInfo, `7a1d0004` AuthRx, `7a1d0005` AuthTx, `7a1d0006` SecureRx and `7a1d0007` SecureTx share the same suffix. Scan by service UUID, connect, negotiate ATT MTU ≥188 (247 recommended), then read all 24 ProtocolInfo bytes. Offsets are protocol `0:1=02`, profile `1:1=01`, min MTU `2:2`, recommended MTU `4:2`, Lock ID `6:16`, capacity `22:1`, reserved `23:1=00`. BLE address and name are discovery metadata. Auth and Secure channels require the encrypted link. Firmware uses no bonding. Enable indications using CCCD `02 00`. Use whole-frame Write Request at offset zero and serialize writes with response indications. ATT success only acknowledges admission. [GATT](../../components/app/src/AccessV2Gatt_Prog.c#L4) · [Transport](../../components/app/src/AccessV2Ble_Prog.c#L32)

| Kind | Endpoint | Wire format |
| --- | --- | --- |
| `02 01` Start | AuthRx | 66 bytes. Offsets: role `2:1=01`, Lock ID `3:16`, Guest ID `19:16`, version `35:4`, fresh app nonce `39:16`, mode `55:1=01`, action `56:1=02`, counter `57:8`, receipt mode `65:1`. |
| `02 02` Challenge | AuthTx | 152 bytes. Marker and kind, transcript T at `2:118`, lock HMAC at `120:32`. |
| `02 03` Proof | AuthRx | 50 bytes. Marker and kind, context ID at `2:16`, app HMAC at `18:32`. Proof submits the action in Start. |
| `02 14` Result | AuthTx | 73 bytes for error or 105 bytes for operation data. Header opcode `0002` for Unlock. No Guest SecureRx session or Owner/Member event subscription. |
| `02 7F` Generic error | AuthTx | 3 bytes, result at offset 2. `02` auth failure, `10` insufficient MTU. |

The transcript T has protocol and Guest auth type at offsets 0 and 1, role/Lock ID/Guest ID/version/app nonce at the same offsets as Start, lock nonce `55:16`, context ID `71:16`, mode `87:1`, action `88:1`, counter `89:8`, revision `97:4`, receipt mode `101:1`, and epoch `102:16`. Verify every echoed field and the lock HMAC before submitting the app HMAC. Use fresh nonces and complete within the 30-second challenge. Unknown, disabled, revoked, stale or counter-ineligible records can produce a dummy challenge. [Codecs](../../components/app/src/AccessV2Codec_Prog.c#L7) · [Eligibility and proof](../../components/app/src/AccessV2Auth_Prog.c#L16)

```text
H = SHA256(T)
salt = SHA256(ASCII("PS_ACCESS_V2_SALT") || T)
PRK = HKDF-Extract-SHA256(salt, K_role)
K_lock_proof = HKDF-Expand-SHA256(PRK, ASCII("PS_ACCESS_V2_LOCK_PROOF") || H, 32)
K_app_proof  = HKDF-Expand-SHA256(PRK, ASCII("PS_ACCESS_V2_APP_PROOF")  || H, 32)
K_c2l        = HKDF-Expand-SHA256(PRK, ASCII("PS_ACCESS_V2_C2L")        || H, 32)
K_l2c        = HKDF-Expand-SHA256(PRK, ASCII("PS_ACCESS_V2_L2C")        || H, 32)
lock_proof = HMAC-SHA256(K_lock_proof, ASCII("PS_ACCESS_V2_LOCK_AUTH") || T)
app_proof  = HMAC-SHA256(K_app_proof,  ASCII("PS_ACCESS_V2_APP_AUTH")  || T)
```

Labels contain exactly the shown ASCII bytes. AES-256-GCM uses the directional key, nonce `BE32(direction) || BE64(sequence)`, and AAD equal to the 56-byte transmitted header. Wire: header, ciphertext[N], tag16. The header offsets are protocol `0:1`, kind `1:1`, direction `2:1`, role `3:1`, Lock ID `4:16`, context ID `20:16`, sequence `36:8`, reference `44:8`, opcode `52:2`, length N `54:2`. Guest Result has direction 1, role 1, sequence 0, reference `FFFFFFFFFFFFFFFF`, and opcode matching Start action. Verify header binding and tag before acting. [Cryptography](../../components/app/src/AccessV2Crypto_Prog.c#L7)

### Guest execute and completion lookup

- **Execute** uses receipt mode `00` and the next counter, starting at 1. Only action `02` can dispatch. The counter is a durable transaction replay cursor, not a usage limit. A motor-busy rejection does not advance it.
- **Completion lookup** uses receipt mode `01`, with a fresh authenticated challenge for the latest accepted counter and matching action. It never moves the motor. A newer accepted operation for that Guest replaces the previously queryable receipt.
- **Result plaintext** starts with result at offset 0. Success has N=33 and operation data at plaintext offsets `1:8` counter, `9:2` action, `11:1` process state, `12:1` reserved zero, `13:4` accepted record revision, `17:16` operation ID. Verify counter, action, and operation ID against local operation state. A later rotation can increase current revision beyond the accepted revision.
- **Process state** is `04 IN_PROGRESS` in the execute response. Lookup can return `02 SUCCESS`, `03 FAILED`, `04 IN_PROGRESS`, or `FF OUTCOME_UNKNOWN`. Success uses the existing handler result after motor/boost cleanup, including latch release where applicable. No Guest position or unsolicited process event is sent. Owner/Member event `8003` continues to use `02`, `03`, `04`.
- The terminal result is kept in RAM and survives BLE disconnects, but is unavailable after reboot. A persisted acceptance queried after reboot returns `FF`; the operation is never redispatched. Legacy historical receipts also return `FF`. Host verification does not establish real motor or flash behavior. [Guest execution and lookup](../../components/app/src/AccessV2Guest_Prog.c#L52) · [Motor result](../../components/app/src/DoorLockingTasks_Prog.c#L296)

Synthetic plaintext acceptance, counter 1, action Unlock, revision 1, operation ID 16 bytes of `99`:

```text
00 0000000000000001 0002 04 00 00000001 99999999999999999999999999999999
```

A separate successful lookup has process byte `02` instead of `04`. Encrypt it with the **fresh lookup** transcript keys. The existing [synthetic V2 vectors](Project-Shield-Access-V2-H1-Test-Vectors.json) still exercise the shared codecs and cryptography. Their historical Guest application plaintext predates this result layout.

| Result | App behavior |
| --- | --- |
| Authenticated `00` | Read process state. Only `02` means physically completed. |
| Authenticated `06` | Action/role denied. Guest execute supports Unlock only. |
| Authenticated `0A` | Motor, calibration, or another operation occupies the adapter. No acceptance. |
| Authenticated `0B` | Definite store failure or reconciliation proved old state. No dispatch. |
| Authenticated `13` | Current state conflict or uncertain persistence. Reconcile with Owner readback before issuing a new action. |
| Authenticated `14` / `FF` result byte | Defensive counter recheck / adapter error. No physical success. Counter failures usually look like auth failure. |
| `02 7F 02` or lock HMAC mismatch | Generic auth failure. Check trusted record/version, replay cursor and Owner state. Never send Proof for an invalid lock HMAC. |
| ATT `84`, missing response, disconnect | Wait for outstanding indication on ATT busy. For uncertainty after Proof, query the attempted counter using receipt mode `01`, or get Owner status. Never automatically repeat motion. Exact duplicate proof on the same current connection may return the same cached ciphertext, never fresh completion data. |
| Admin `01`, `03`, `11` | Malformed input, unknown role/ID, or exhausted database capacity. Capacity is shared with Members and includes tombstones. |

## Guest app flow

```mermaid
sequenceDiagram
    participant O as Owner app
    participant L as Lock
    participant G as Guest app
    O->>L: Authenticate Owner and send ADD_GUEST 0101
    L-->>O: Authenticated creation success and revision
    O-->>G: Share invitation over authenticated encrypted channel
    G->>G: Import and secure credential and replay cursor
    G->>L: Discover by service, match Lock ID, enable AuthTx indications
    G->>L: Start action 02, execute, next counter
    L-->>G: Challenge with lock HMAC
    G->>L: Verify HMAC then submit App Proof
    L-->>G: Authenticated result with operation ID and IN_PROGRESS
    G->>L: Fresh Start and Proof for latest operation lookup
    L-->>G: Authenticated process state
    O->>L: Authenticate Owner and send Disable 0102 or Revoke 0103
    L-->>O: Authenticated commit acknowledgement
    G->>L: Subsequent Guest authentication
    L-->>G: Generic authentication failure
```

Store Guest credentials in platform-protected storage. Bind them to Lock ID, role and key version. Persist the last accepted counter and unresolved attempt before losing app state. Wait for confirmed completion or explicit user reconciliation before offering another action. Once reconciled, repeat with a fresh nonce and the next counter. If the local cursor is lost or acceptance uncertain, use a matching lookup or authorized Owner status rather than guessing. Store updates from authenticated responses only. Treat a schedule badge or a disconnected phone as app state. A confirmed Owner write is what changes lock authorization.

