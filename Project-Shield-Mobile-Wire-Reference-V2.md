# Project Shield Mobile Wire Reference V2

The [Owner-controlled Guest Access contract](GUEST_ACCESS_MOBILE_INTEGRATION.md) defines Guest completion lookup, scheduling, and compatibility. Historical synthetic vectors preserve their original application plaintext.

Current policy (2026-10-12):0002 UNLOCK uses persisted Latch Enabled00 -> JULP05 or01 -> CULP03;0021 SET_LATCH_ENABLED remains one byte.0003 is reserved: new execution returns06 without reservation, ID, movement or persistence; existing Guest receipt lookup stays supported. Guest Unlock and completion lookup follow the [current Guest Access contract](GUEST_ACCESS_MOBILE_INTEGRATION.md). Wizard order is03 CULP ->02 CLP ->05 JULP ->04 JLP; STATUS and explicit FINISH are unchanged. GATT, crypto, Claim and authentication stay compatible. See the Guest contract for updated plaintext fields.

Source audit: 2026-10-07. The attached worktree is detached at `3745a36` and predates V2. These documents describe the **current working files** in the primary `Add-Security` checkout at `54549b1`, including H1-CAL-001 and the explicitly approved calibration FINISH source fix, at `C:/Users/Surface/Desktop/Workstation/Github/Project-Shield-ESP32/project-shield`. They do not assert that this older worktree builds V2. This approved follow-up changes only calibration source/allowlist/session adapters; no hardware or credentials were changed. Referenced existing JSON fixtures live in that primary checkout; export them unchanged alongside these documents when distributing a portable package.

Precedence: frozen H1 → approved H1-CAL-001 correction → conforming current production source → GATT/contract artifacts → historical reports. Historical V1/preimplementation statements are provenance. Reviewed: revised H1, final role matrix, final section of proposed GATT and GATT JSON, H2 Stage-5/plan, H1 review/public vectors, implementation contract/README, calibration closure and subsequent corrected deployment report; AccessV2 codec/crypto/auth/session/Claim/Guest/admin/store/GATT/BLE, native BLEV2/security startup and configuration/calibration/operations adapters.

## A. Constants

All displayed protocol bytes/opcodes/result codes are **hexadecimal**; offsets, sizes, counts and times are decimal. All multi-byte protocol integers are unsigned **big-endian**; IDs/nonces/keys are opaque raw arrays. CCCD is the only little-endian value. No padding, implicit separators, NUL terminators or trailing bytes.

| Constant | Exact value |
| --- | --- |
| Runtime protocol / profile | 02 / 01 |
| Claim marker / phase | C1 / 00 initial, 01 pending recovery |
| Minimum / recommended ATT MTU | 188 / 247 |
| Capacity | One separate Owner; 16 shared Member/Guest slots including tombstones |
| Role | 00 Member; 01 Guest; 02 Owner |
| Auth type in T | 00 Owner/Member; 01 Guest |
| Mode | 00 normal Owner/Member; 01 Guest; 02 pending Owner ACK only |
| Action | 00 session; 01 Lock; 02 policy-controlled Unlock; 03 reserved Unlatch |
| Receipt mode | 00 session/execute; 01 latest Guest receipt |
| Auth packet kind | 01 Start; 02 Challenge; 03 App Proof; 7F error |
| Claim packet kind | 20 Start; 21 Challenge; 22 Proof; 23 Delivery; 7F error |
| Runtime frame kind | 10 command; 11 response; 12 event; 13 Auth Result; 14 Guest Result |
| Direction | 00 c2l; 01 l2c |
| Reference sentinel | FFFFFFFFFFFFFFFF (BE64) |
| CCCD bytes | 00 00 disable; 02 00 indicate; 01 00 and 03 00 rejected |
| IDs / nonces / epoch | 16 bytes; nonzero where specified |
| Credentials / SHA256 / HMAC / derived keys | 32 bytes |
| GCM nonce / tag / AEAD header | 12 / 16 / 56 bytes |
| Runtime frame maximum / payload maximum | 185 / 113 bytes; SecureRx payload ≤61 |
| Lock state | 02 CLP completely locked; 03 CULP completely unlocked; 04 JLP just locked; 05 JULP just unlocked; FF unavailable |
| Door state | 00 open; 01 closed; FF unavailable/disabled |
| STATUS process | 00 running; 01 idle; FF unavailable |
| Process event outcome | 02 SUCCESS; 03 FAILED; 04 IN_PROGRESS |
| Battery | 0..100 decimal; FF unavailable |
| Calibration state | 02 success; 03 encoder failure; 04 door failure; 05 trial failure; 06 memory failure; FF unavailable; 00 undefined |
| Encoder step | 02 CLP; 03 CULP/home (first); 04 JLP; 05 JULP |
| Door calibration step | 02 widely open; 03 ajar; 04 closed |
| Boolean | 00 false/disabled; 01 true/enabled |
| Name | Length 1..19, printable ASCII 20..7E, zero unused tail |

## B. Complete GATT table

| Service UUID | Characteristic UUID | Name | Direction | Properties | ATT permissions | Max bytes | CCCD | Family / purpose / flow |
| --- | --- | --- | --- | --- | --- | ---: | --- | --- |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0001-6d8f-4b9c-a3e1-505348563200` | ProtocolInfo | lock→phone | Read (02) | Public read 0001 | 24 | None | 02 /01 /min_MTU:BE16 /recommended:BE16 /lock_id16 /capacity1 /reserved0 |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0002-6d8f-4b9c-a3e1-505348563200` | BootstrapRx | phone→lock | Write Request (08) | Encrypted write 0020 | 82 | None | C1 20 Start34 or C1 22 Proof82; frozen C1 binding |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0003-6d8f-4b9c-a3e1-505348563200` | BootstrapTx | lock→phone | Read + Indicate (22) | Encrypted read 0002 | 134 | 2902; encrypted R/W 0022 | C1 21 Challenge99; C1 23 encrypted Delivery134; C1 7F error3 |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0004-6d8f-4b9c-a3e1-505348563200` | AuthRx | phone→lock | Write Request (08) | Encrypted write 0020 | 66 | None | 02 01 Start66 or 02 03 AppProof50 |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0005-6d8f-4b9c-a3e1-505348563200` | AuthTx | lock→phone | Read + Indicate (22) | Encrypted read 0002 | 152 | 2902; encrypted R/W 0022 | 02 02 Challenge152; AUTH_RESULT73; GUEST_RESULT73/105; 02 7F error3 |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0006-6d8f-4b9c-a3e1-505348563200` | SecureRx | phone→lock | Write Request (08) | Encrypted write 0020 | 133 | None | 02 10 header56 /ciphertext0..61 /tag16; strict frozen sequence/opcode payload |
| `7a1d0000-6d8f-4b9c-a3e1-505348563200` | `7a1d0007-6d8f-4b9c-a3e1-505348563200` | SecureTx | lock→phone | Read + Indicate (22) | Encrypted read 0002 | 185 | 2902; encrypted R/W 0022 | 02 11 response or 02 12 event: header56 /ciphertext1..113 /tag16 |

18 attributes: service, seven declarations/values, three CCCDs. Standard SDK GAP/GATT metadata may also exist. No raw battery/lock/configuration/calibration service bypass. Application public metadata contains no ownership, setup presence, user list, state, counters or keys.

CCCD exact LE bytes: `00 00` disable; `02 00` indications. Notification `01 00`, combined `03 00`, other/trailing bytes are rejected. Despite informal “notification” terminology, these three Tx paths use **indications**, with confirmation. Enable BootstrapTx before BootstrapRx, AuthTx before AuthRx, SecureTx before SecureRx. SecureTx runtime events additionally require authenticated opcode0040 and a current Owner/Member mode00 session. CCCD does not grant authority. ATT Write Response / indication confirmation is not application success, physical completion or CLAIM_ACK.


## C. Packet layouts


The following tables are generated from reviewed canonical codecs and frozen definitions. Payload-relative offsets become ciphertext positions at wire offset56; contents are usable only after GCM authentication/decryption. Every response/error length is stated explicitly. No optional bytes are implied.

### ProtocolInfo — lock→app, ProtocolInfo read

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | profile | 1 | 01 |
| 2 | minimum MTU | 2 | BE16, 188 decimal |
| 4 | recommended MTU | 2 | BE16, 247 decimal |
| 6 | lock_id | 16 | Raw public opaque identity |
| 22 | capacity | 1 | 16 decimal |
| 23 | reserved | 1 | 00 |

Exact length: **24 bytes**.

### Auth Start — app→lock, AuthRx, 02/01

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | kind | 1 | 01 |
| 2 | role | 1 | 00/01/02 |
| 3 | lock_id | 16 | Raw fixed bytes; nonzero |
| 19 | user_id | 16 | Raw fixed bytes; nonzero |
| 35 | key_version | 4 | BE32, nonzero |
| 39 | nonce_app | 16 | Raw fixed bytes; nonzero |
| 55 | mode | 1 | 00/01/02 per role |
| 56 | action | 1 | 00 session or 01..03 Guest |
| 57 | counter | 8 | BE64; 0 session, nonzero Guest |
| 65 | receipt_mode | 1 | 00/01 per mode |

Exact length: **66 bytes**.

### Transcript T — hashed/proved, not a standalone GATT message

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | auth type | 1 | 00 Owner/Member; 01 Guest |
| 2 | role | 1 | 00 Member / 01 Guest / 02 Owner |
| 3 | lock_id | 16 | Raw fixed bytes; nonzero |
| 19 | user_id | 16 | Raw fixed bytes; nonzero |
| 35 | key_version | 4 | BE32, 1..FFFFFFFF |
| 39 | nonce_app | 16 | Raw fixed bytes; nonzero |
| 55 | nonce_lock | 16 | Raw fixed bytes; nonzero |
| 71 | context_id | 16 | Raw fixed bytes; nonzero |
| 87 | mode | 1 | 00 runtime / 01 Guest / 02 pending Owner ACK |
| 88 | action | 1 | 00 session / 01 Lock / 02 Unlock / 03 Unlatch |
| 89 | Guest counter | 8 | BE64; session0, Guest nonzero |
| 97 | record_revision | 4 | BE32, nonzero authoritative value |
| 101 | receipt_mode | 1 | 00 execute/session / 01 latest receipt |
| 102 | epoch | 16 | Raw fixed bytes; nonzero |

Exact length: **118 bytes**.

### Challenge — lock→app, AuthTx, 02/02

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | kind | 1 | 02 |
| 2 | T.protocol | 1 | 02 |
| 3 | T.auth type | 1 | 00 Owner/Member; 01 Guest |
| 4 | T.role | 1 | 00 Member / 01 Guest / 02 Owner |
| 5 | T.lock_id | 16 | Raw fixed bytes; nonzero |
| 21 | T.user_id | 16 | Raw fixed bytes; nonzero |
| 37 | T.key_version | 4 | BE32, 1..FFFFFFFF |
| 41 | T.nonce_app | 16 | Raw fixed bytes; nonzero |
| 57 | T.nonce_lock | 16 | Raw fixed bytes; nonzero |
| 73 | T.context_id | 16 | Raw fixed bytes; nonzero |
| 89 | T.mode | 1 | 00 runtime / 01 Guest / 02 pending Owner ACK |
| 90 | T.action | 1 | 00 session / 01 Lock / 02 Unlock / 03 Unlatch |
| 91 | T.Guest counter | 8 | BE64; session0, Guest nonzero |
| 99 | T.record_revision | 4 | BE32, nonzero authoritative value |
| 103 | T.receipt_mode | 1 | 00 execute/session / 01 latest receipt |
| 104 | T.epoch | 16 | Raw fixed bytes; nonzero |
| 120 | lock_proof | 32 | HMAC-SHA256; verify before App Proof |

Exact length: **152 bytes**.

### App Proof — app→lock, AuthRx, 02/03

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | kind | 1 | 03 |
| 2 | context_id | 16 | Exactly matching challenge |
| 18 | app_proof | 32 | HMAC-SHA256 |

Exact length: **50 bytes**.

### Generic runtime error — lock→app, AuthTx

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | kind | 1 | 7F |
| 2 | result | 1 | 01 / 02 / 09 / 10 / 12 only in generic runtime codec |

Exact length: **3 bytes**.

### Canonical AEAD header — all runtime protected frames

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | protocol | 1 | 02 |
| 1 | kind | 1 | 10 command / 11 response / 12 event / 13 auth / 14 Guest |
| 2 | direction | 1 | 00 app→lock / 01 lock→app |
| 3 | role | 1 | Current authenticated record role |
| 4 | lock_id | 16 | Current transcript identity |
| 20 | context_id | 16 | Current transcript context |
| 36 | sequence | 8 | BE64, 0..65535 |
| 44 | reference | 8 | BE64 request sequence on response; otherwise FFFFFFFFFFFFFFFF |
| 52 | opcode | 2 | BE16, allowlisted operation / event |
| 54 | payload length N | 2 | BE16, ciphertext length excluding tag; 0..113 with kind-specific restrictions |

Exact length: **56 bytes**.

Ciphertext starts at56, length N; tag starts at56+N, length16; total72+N. Auth Result: N1, total73, AuthTx, kind13/op0000/sequence0. Guest error: N1, total73, AuthTx, kind14/op=action/sequence0. Guest receipt: N33, total105, AuthTx, kind14/op=action/sequence0. Commands: SecureRx kind10; responses: SecureTx kind11. Events: SecureTx kind12. Validate all header fields against the context and strict directional sequence before applying results.

### Auth Result success plaintext — AuthTx kind13

Header56 uses direction01, Owner02/Member00, current lock/context, sequence0, referenceFFFFFFFFFFFFFFFF, opcode0000, N1. Ciphertext at56/tag at57; total73.

| Offset | Field | Bytes | Encoding / validation |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 SUCCESS only establishes context |

Exact length: **1 bytes**.

### Common protected error plaintext — kind11 or kind14

Kind11 uses matching request opcode/reference/current next l2c sequence; kind14 uses action opcode/sequence0/sentinel reference. N1, ciphertext at56/tag at57; total73. Runtime fatal session failures can drop/terminate instead of emitting a frame.

| Offset | Field | Bytes | Encoding / validation |
| ---: | --- | ---: | --- |
| 0 | result | 1 | Nonzero defined result code; no success tail |

Exact length: **1 bytes**.

### Guest accepted receipt — relative to receipt32

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | counter | 8 | BE64, latest accepted nonzero counter |
| 8 | action | 2 | BE16, 0001 / 0002 / 0003 |
| 10 | process_state | 1 | 02 success / 03 failed / 04 in progress / FF outcome unknown |
| 11 | reserved | 1 | 00 |
| 12 | accepted_record_revision | 4 | BE32, nonzero; may precede later lifecycle revision |
| 16 | operation_id | 16 | Raw fixed bytes; nonzero |

Exact length: **32 bytes**.

### Guest success plaintext — inside AuthTx Guest frame

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | counter | 8 | BE64, latest accepted nonzero counter |
| 9 | action | 2 | BE16, 0001 / 0002 / 0003 |
| 11 | process_state | 1 | 02 success / 03 failed / 04 in progress / FF outcome unknown |
| 12 | reserved | 1 | 00 |
| 13 | accepted_record_revision | 4 | BE32, nonzero; may precede later lifecycle revision |
| 17 | operation_id | 16 | Raw fixed bytes; nonzero |

Exact length: **33 bytes**.

### Claim Start — app→lock, BootstrapRx, C1/20

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | marker | 1 | C1 |
| 1 | kind | 1 | 20 |
| 2 | lock_id | 16 | Trusted onboarding identity, nonzero |
| 18 | nonce_app | 16 | Fresh nonzero CSPRNG bytes |

Exact length: **34 bytes**.

### Claim Challenge — lock→app, BootstrapTx, C1/21

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | marker | 1 | C1 |
| 1 | kind | 1 | 21 |
| 2 | phase | 1 | 00 initial / 01 pending recovery |
| 3 | lock_id | 16 | Match trusted onboarding |
| 19 | enrollment_id | 16 | Raw fixed bytes; nonzero |
| 35 | epoch | 16 | Raw fixed bytes; nonzero |
| 51 | original_nonce | 16 | Raw fixed bytes; nonzero |
| 67 | fresh_nonce | 16 | Raw fixed bytes; nonzero |
| 83 | nonce_app | 16 | Exactly echoed Start nonce |

Exact length: **99 bytes**.

### Claim Proof — app→lock, BootstrapRx, C1/22

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | marker | 1 | C1 |
| 1 | kind | 1 | 22 |
| 2 | enrollment_id | 16 | Match current challenge |
| 18 | binding_proof | 32 | HMAC over ASCII label + complete Challenge99 |
| 50 | original_claim_proof | 32 | Initial HMAC; recovery exactly zero32 |

Exact length: **82 bytes**.

### Owner Delivery — lock→app, BootstrapTx, C1/23

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | marker | 1 | C1 |
| 1 | kind | 1 | 23 |
| 2 | enrollment_id | 16 | Match challenge |
| 18 | epoch | 16 | Match challenge then Owner transcript |
| 34 | original_nonce | 16 | Match challenge; K_claim input |
| 50 | initial_key_version | 4 | BE32, 1 |
| 54 | original_delivery | 80 | Exact nested original format below |

Exact length: **134 bytes**.

### Nested original delivery80 — outer wire offset54

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | format | 1 | 02, retained original Claim format |
| 1 | kind | 1 | 41 |
| 2 | result | 1 | 00 |
| 3 | payload length byte | 1 | 4C (=76 decimal), one byte |
| 4 | owner_id | 16 | Nonzero; also delivery AAD input |
| 20 | IV | 12 | Raw random GCM nonce |
| 32 | encrypted K_owner | 32 | AES-256-GCM ciphertext under K_claim |
| 64 | tag | 16 | GCM tag; AAD label32+lock16+owner16 |

Exact length: **80 bytes**.

Nested absolute wire offsets in Delivery134: format54, kind55, result56, payload-length57, OwnerID58, IV74, encrypted Owner key86, tag118. No extra field or tag for the outer C1 wrapper. Binding/association checks in Wire Reference F are mandatory.

### Claim error — lock→app, BootstrapTx

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | marker | 1 | C1 |
| 1 | kind | 1 | 7F |
| 2 | result | 1 | Current V2 result namespace; no success tail |

Exact length: **3 bytes**.

### User metadata entry — no credential, relative offsets

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | role | 1 | 00 Member / 01 Guest; USER_STATUS may include Owner02 |
| 1 | user_id | 16 | Raw ID |
| 17 | key_version | 4 | BE32 |
| 21 | record_revision | 4 | BE32 |
| 25 | enabled | 1 | 00/01 |
| 26 | reserved | 1 | 00 |
| 27 | execution_counter | 8 | BE64; Member/Owner0 |

Exact length: **35 bytes**.


## D. Master opcode catalog

| Opcode | Name | Roles | Request N | Success N | Error N | Side effect | Persistent? | Physical? | Availability |
| --- | --- | --- | ---: | --- | ---: | --- | --- | --- | --- |
| 0001 | LOCK | Owner/Member; Guest handshake | 0 | 17 | 1 | Reserve/dispatch, operation ID | No | Yes | Owner/Member active; Guest execute denied |
| 0002 | UNLOCK | Owner/Member; Guest handshake | 0 | 17 | 1 | Reserve/dispatch, operation ID | No | Yes | Guest uses action-bound AuthRx and AuthTx. See current Guest contract. |
| 0003 | UNLATCH (reserved) | Execution denied | 0 | None | 1 | None; result06 before reservation | No | No | Reserved; historical Guest receipts only |
| 0010 | STATUS | Owner/Member | 0 | 6 | 1 | Observe cached state only | No | No | Implemented |
| 0011 | GET_CONFIG | Owner/Member | 0 | 24 | 1 | Read configuration | No | No | Implemented |
| 0020 | SET_DOOR_SENSOR | Owner/Member | 1 | 1 | 1 | Save setting; RAM can change before error | Yes | No | Implemented |
| 0021 | SET_LATCH_ENABLED | Owner/Member | 1 | 1 | 1 | Save setting; RAM can change before error | Yes | No | Implemented |
| 0022 | SET_UNLATCH_TIME | Owner/Member | 1 | 1 | 1 | Save setting; RAM can change before error | Yes | No | Implemented |
| 0023 | SET_DEVICE_NAME | Owner/Member | 20 | 1 | 1 | Save setting; RAM can change before error | Yes | No | Implemented |
| 0030 | CALIBRATION_START | Owner/Member | 0 | 1 | 1 | Calibration supervised adapter | No | Calibration hardware | Implemented |
| 0031 | CALIBRATION_ENCODER_STEP | Owner/Member | 1 | 1 | 1 | Calibration supervised adapter | Staged until validation | Calibration hardware | Implemented |
| 0032 | CALIBRATION_DOOR_STEP | Owner/Member | 1 | 1 | 1 | Calibration supervised adapter | No | Calibration hardware | Implemented |
| 0033 | CALIBRATION_STOP | Owner/Member | 0 | 1 | 1 | Calibration supervised adapter | No | Calibration hardware | Implemented |
| 0034 | CALIBRATION_FINISH | Owner/Member, originating mode00 context | 0 | 2 | 1 | Validate/trial/cache final state/end supervision | Saves only after valid steps/trial; failures may be partial | Yes: explicit validation trial | Implemented, approved post-H1 addition |
| 0040 | SUBSCRIBE_RUNTIME | Owner/Member | 1 | 1 | 1 | Context subscription | No | No | Implemented |
| 0100 | ADD_MEMBER | Owner | 52 | 5 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0101 | ADD_GUEST | Owner | 53 | 5 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0102 | DISABLE_USER | Owner | 21 | 5 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0103 | REVOKE_USER | Owner | 21 | 5 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0104 | ROTATE_MEMBER | Owner | 61 | 9 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0105 | ROTATE_GUEST | Owner | 61 | 9 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0106 | ROTATE_OWNER | Owner | 44 | 9 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 0107 | LIST_USERS | Owner | 2 | 8+35*c; c=0..3 | 1 | Metadata read | No | No | Implemented |
| 0108 | USER_STATUS | Owner | 17 | 36 | 1 | Metadata read | No | No | Implemented |
| 0109 | FACTORY_RESET | Owner | 16 | 1 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |
| 010A | CLAIM_ACK | Owner matching mode02/00 | 32 | 1 | 1 | Atomic access lifecycle mutation | Yes | No | Implemented |

Events share the opcode namespace (no request or success-result prefix):

| Opcode | Name | Authority | Payload N | Frame | Side effect / persistence / physical | Availability |
| --- | --- | --- | ---: | ---: | --- | --- |
| 8001 | LOCK_EVENT | Active Owner/Member mode00 + 0040 + SecureTx CCCD | 1 | 73 | Observation, cached final state; no finalization | Implemented |
| 8002 | DOOR_EVENT | Active Owner/Member mode00 + 0040 + SecureTx CCCD | 1 | 73 | Observation, cached final state; no finalization | Implemented |
| 8003 | PROCESS_EVENT | Active Owner/Member mode00 + 0040 + SecureTx CCCD | 17 | 89 | Observation, cached final state; no finalization | Implemented |
| 8004 | BATTERY_EVENT | Active Owner/Member mode00 + 0040 + SecureTx CCCD | 1 | 73 | Observation, cached final state; no finalization | Implemented |
| 8005 | CALIBRATION_EVENT | Active Owner/Member mode00 + 0040 + SecureTx CCCD | 1 | 73 | Observation, cached final state; no finalization | Implemented |

`0000` is Auth Result only, not an authorized command opcode. Guest action01..03 maps to opcode0001..0003 in AuthTx kind14, never SecureRx. Unauthenticated clients have no command/event authority. Mode02 allows only010A. Every command error is N1/frame73, with no success tail.

## E. Result codes and ATT statuses

Production dispatchers encode numeric results directly rather than defining a separate named C result enum. The complete symbolic namespace below is taken from frozen H1 and checked against current numeric return paths; do not import historical AuthorizationResult/V1 enum meanings.

V2 result:u8 is a new namespace, not old Authorization/V1 numerical meanings. All error response plaintexts are one byte. Before proof, existence/disabled/stale-version/counter/role failures collapse into AUTH_FAILED; strict malformed writes may return ATT errors. Defined codes need not all be emitted by each route. In particular AuthRx boolean failures commonly collapse to02, while Claim can expose bounded bootstrap/state errors. Do not infer user existence or use availability from a dummy challenge/error.

| Hex | Frozen symbolic name | Meaning / mobile reaction |
| --- | --- | --- |
| 00 | SUCCESS | Accepted/committed; correlate opcode/reference and parse exact success tail; not mechanical completion |
| 01 | INVALID_PACKET | Invalid canonical packet/payload; fix encoding, no blind retry |
| 02 | AUTH_FAILED | Generic proof/credential/ineligible failure; discard context; verify association/credential; no enumeration |
| 03 | USER_NOT_FOUND | Authenticated Owner metadata lookup absent; refresh user state |
| 04 | USER_DISABLED | Defined V2 status; pre-auth disabled credential collapses to02; do not assume distinct wire emission |
| 05 | OWNER_REQUIRED | Defined authenticated Owner prerequisite; not trust in client role flags |
| 06 | ROLE_NOT_AUTHORIZED | Authenticated fixed-role ceiling/restricted mode; do not retry with a forged role |
| 07 | INVALID_CHALLENGE | Defined challenge mismatch; external runtime route may collapse to02; obtain fresh challenge |
| 08 | CHALLENGE_EXPIRED | Defined TTL failure; runtime route may collapse to02; fresh nonce/challenge |
| 09 | RATE_LIMITED | Back off60 seconds as applicable; reconnect does not erase limiter; AuthRx may collapse failure to02 |
| 0A | BUSY | No operation acceptance; honor the actuator and worker interlocks |
| 0B | STORAGE_FAILURE | Positively confirmed noncommit where commit semantics apply; no physical acceptance; new transaction only after state is safe |
| 0C | NO_REMAINING_USES | Reserved historical result; current Guest access does not emit it |
| 0D | INVALID_SEQUENCE | Defined replay/order failure; current session may terminate/drop without this explicit response; reauthenticate |
| 0E | INVALID_SESSION | Defined dead-context result; drop keys and reauthenticate; no sequence reset |
| 0F | KEY_VERSION_MISMATCH | Defined lifecycle/version failure; pre-auth mismatch collapses02; obtain authorized current credential |
| 10 | MTU_REQUIRED | Negotiate≥188 and reread metadata before restarting |
| 11 | CAPACITY | 16 shared occupied/tombstone slots exhausted; no ID reuse until Owner reset |
| 12 | SETUP_MISSING | Bootstrap setup absent; trusted provisioning required; no global substitute |
| 13 | STATE_CONFLICT | Lifecycle/epoch/revision/pending mismatch or untrusted/uncertain storage outcome; reconcile/fresh Claim recovery; never assume noncommit |
| 14 | INVALID_COUNTER | Defined authenticated Guest mismatch; pre-auth invalid eligibility may collapse02; query/reconcile safely, never adjust blindly |
| FF | INTERNAL_ERROR | Adapter/crypto/internal failure; stop operation and collect sanitized diagnostics |

Runtime generic error codec permits only01,02,09,10,12; its length3 includes02/7F. C1 Claim errors share V2 result meanings and may include storage/state/internal codes. No V1-only statuses were imported as compatibility results.

ATT is separate: source V2_ATT_OK00; HANDLE01; READ02; WRITE03; AUTH05; UNSUPPORTED06; OFFSET07; APP_AUTH08; LENGTH0D; ENCRYPTION0F; RESOURCES11; BUSY84. These are transport/attribute statuses, not V2 application result bytes. Fix handle/properties/security/offset/length; BUSY means bounded queue/pending response, not accepted operation. Some native errors use SDK ATT status names with the same numeric meanings.

### Separate ATT status table

| Hex | Source symbol | Meaning | Mobile action |
| --- | --- | --- | --- |
| 00 | V2_ATT_OK | ATT success | Await authenticated application result |
| 01 | V2_ATT_HANDLE | Invalid handle | Rediscover exact service/characteristic |
| 02 | V2_ATT_READ | Read not permitted | Fix characteristic/property use |
| 03 | V2_ATT_WRITE | Write not permitted | Use Rx Write Request; no write-command |
| 05 | V2_ATT_AUTH | Invalid connection/authentication | Restore transport; fresh app context |
| 06 | V2_ATT_UNSUPPORTED | Unsupported ATT operation | No prepare/execute/read-blob fallback |
| 07 | V2_ATT_OFFSET | Nonzero offset | Whole-value offset0 only |
| 08 | V2_ATT_APP_AUTH | Cached slot not authorized/current | Fresh handshake/request; no authority from read |
| 0D | V2_ATT_LENGTH | Wrong length/canonical value | Fix codec/CCCD; handshake may be invalidated |
| 0F | V2_ATT_ENCRYPTION | Link not encrypted | Secure transport before protected ATT |
| 11 | V2_ATT_RESOURCES | Insufficient resources | Bounded backoff/diagnose |
| 84 | V2_ATT_BUSY | Pending request/queue gate | Wait; rejected admission has no effects |

## F. Crypto reference

K_setup/K_owner/K_member/K_guest: independent random32 bytes. User/context/session IDs, app/lock nonces, enrollment ID and ownership epoch:16 bytes; authenticated context/nonces nonzero and fresh. Proof/HMAC/SHA256 outputs32; GCM nonce/Claim IV12; tag16. key_version and record_revision BE32; execution/sequence/reference counters BE64. Mobile receives no K_device or K_root. IDs/MAC/name/package are not credential material or authorization.

T is the exact118-byte transcript in Wire Reference C, including role, lock/user identity, version, both fresh nonces, context, mode/action/counter, authoritative revision/receipt mode/epoch. App validates all echoed Start fields, mode/type/canonical values and trusted lock/user association before proving. Revision and epoch are trusted only after lock proof succeeds; invitations cannot supply authoritative revision.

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

Labels exact ASCII, no NUL/newline. JSON labels give exact hex bytes and vectors; use standard RFC5869 HKDF/HMAC and constant-time verification. AES-256-GCM: K_c2l for app→lock, K_l2c for lock→app; AAD exactly the canonical56-byte transmitted header; nonce `BE32(direction) || BE64(sequence)` (direction0 or1). Wire is header56 || ciphertext[N] || tag16, total72+N. Verify GCM/tag/header/context before using plaintext. Claim crypto is specified in Wire Reference F, never reused as a runtime key schedule.


| ASCII (exact; no NUL/newline) | Bytes | Hex |
| --- | ---: | --- |
| `PS_ACCESS_V2_SALT` | 17 | `50535f4143434553535f56325f53414c54` |
| `PS_ACCESS_V2_LOCK_PROOF` | 23 | `50535f4143434553535f56325f4c4f434b5f50524f4f46` |
| `PS_ACCESS_V2_APP_PROOF` | 22 | `50535f4143434553535f56325f4150505f50524f4f46` |
| `PS_ACCESS_V2_C2L` | 16 | `50535f4143434553535f56325f43324c` |
| `PS_ACCESS_V2_L2C` | 16 | `50535f4143434553535f56325f4c3243` |
| `PS_ACCESS_V2_LOCK_AUTH` | 22 | `50535f4143434553535f56325f4c4f434b5f41555448` |
| `PS_ACCESS_V2_APP_AUTH` | 21 | `50535f4143434553535f56325f4150505f41555448` |
| `PS_CLAIM_BIND_V2` | 16 | `50535f434c41494d5f42494e445f5632` |
| `OWNER_CLAIM_V1` | 14 | `4f574e45525f434c41494d5f5631` |
| `CLAIM_SESSION_V1` | 16 | `434c41494d5f53455353494f4e5f5631` |
| `PROJECT_SHIELD_OWNER_DELIVERY_V1` | 32 | `50524f4a4543545f534849454c445f4f574e45525f44454c49564552595f5631` |

Claim inputs are raw fixed bytes, never display UUID strings:

```text
pair = lock_id[16] || original_nonce[16]                 // 32 bytes
binding_proof = HMAC-SHA256(K_setup, ASCII("PS_CLAIM_BIND_V2") || ClaimChallenge[99])
initial_original_proof = HMAC-SHA256(K_setup, ASCII("OWNER_CLAIM_V1") || pair)
recovery_original_proof = zero[32]
K_claim = HMAC-SHA256(K_setup, ASCII("CLAIM_SESSION_V1") || pair)
delivery_AAD = ASCII("PROJECT_SHIELD_OWNER_DELIVERY_V1") || lock_id[16] || owner_id[16]
// delivery_AAD = 64 bytes; IV = nested delivery[20:32]; ciphertext[32:64]; tag[64:80]
K_owner = AES-256-GCM-Decrypt(K_claim, IV[12], ciphertext[32], delivery_AAD[64], tag[16])
```

The original delivery prefix `02 41 00 4C` and labels ending V1 are frozen Claim compatibility bytes, **not V1 runtime fallback**. Validate outer delivery enrollment/epoch/original nonce against challenge and subsequent authenticated Owner transcript; outer C1 has no additional GCM tag. Recovery returns identical original delivery. K_claim is temporary; destroy after authenticated import. No storage/root derivation belongs in the mobile schedule.

## G. Session numbers

| Limit | Exact value / behavior |
| --- | --- |
| Auth / Claim challenge TTL | 30 seconds from issuance; matching proof consumes before validation |
| Start minimum interval | 1 second |
| Owner / setup failed proof threshold | 5 |
| Member / Guest failed proof threshold | 8 |
| Cooldown | 60 seconds; survives reconnect in RAM; not reboot-proof |
| Owner/Member inactivity | 600 seconds; only fresh successful requests refresh |
| Owner/Member absolute lifetime | 900 seconds from proof acceptance |
| Guest candidate | Challenge issuance +30 seconds; no reusable session |
| c2l start | 0 |
| l2c start | Auth/Guest result0; session response/events start1 |
| Sequence maximum | 65535 inclusive, BE64 field |
| Per-direction new frame budget | 65536; confirmation/events count |
| Outstanding application request | 1, until indication confirmation |
| Worker queue depth | 4 |
| Indication confirmation timeout | 30 seconds; disconnect/invalidate |
| Connection/application Tx read-cache lifetime | 30 seconds |
| BLE connections | 1 |

Session ends on disconnect/reboot/expiry/exhaustion/invalid tag or sequence/lifecycle change. Cooldown is not persisted. Exact cached ciphertext is retransmitted unchanged and consumes no new nonce/frame. No key/sequence restoration or resynchronization after reconnect.

## H. Operation payloads

Approved post-H1 calibration fix, 2026-10-07: **0034 CALIBRATION_FINISH**. The V2 registry previously used0030..0033 and left0034 unassigned; retired V1's0x34 reset is a different namespace and supplies no reservation. Runtime protocol02/profile01, GATT/MTU/header/crypto/roles/Claim/AccessStore and Guest gate are unchanged. Frozen H1 remains the baseline with this explicitly approved addition.

STATUS0010 is observation-only at every workflow stage. It reads cached calibration state, never ends/calibrates/trials/saves. START resets final state toFF. STOP0033 cancels only, shuts down resources, saves nothing and cannot produce successful calibration. FINISH0034 alone validates collected steps, runs the existing physical trial once, saves after successful validation/trial and ends supervision safely.

Owner/Member mode00 only, in the same still-live context that successfully started calibration. Missing ownership returns STATE_CONFLICT13, Guest/unauthenticated/restricted mode denied. Request is empty (frame72). Processed FINISH returns application result00 + calibration_state02..06 (N2/frame74); only02 means successful calibration. Encoder/missing-position failure03, required door missing/bad04, trial failure05, persistence failure06. Hardware interlock BUSY0A or adapter/liveness/internal failureFF uses ordinary one-byte error (frame73), no state tail; STATUS/event state isFF where no final state is available. State00 is undefined and never emitted.

An admitted, correctly formed owned FINISH attempt ends supervision even on BUSY/internal error; malformed/cross-context rejection has no workflow effects. STOP/disconnect/expiry/revoke safely cancel. A new context cannot inherit calibration. Exact immediate duplicate ciphertext returns the same cached response without another trial/save; fresh-sequence FINISH after completion is STATE_CONFLICT. Never automatically rerun an uncertain FINISH after reconnect. Cache is RAM-only: finish state survives within the boot until START/cancel, not a durable operation receipt. Lost final response may read cached STATUS if still available; FF does not prove noncommit. New workflow/trial requires a deliberate action under safe physical conditions.

The existing synchronous trial is reused without motor redesign. Liveness is checked before trial and before saving, and cancellation after trial suppresses save/response and shuts down resources. Link loss cannot undo a trial already started; no automatic second trial occurs. Existing calibration NVS writes are not redesigned into an atomic snapshot; MEMORY_FAILURE never reports success, but partial persistence/power-loss certification remains open. Use FINISH's state (and8005) for calibration completion, not an unrelated0001/0002 operation_id/process event.

### 0001 LOCK — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **72 bytes**, plaintext **0**; kind11 success **89 bytes**, plaintext **17**; every error **73 bytes**. Owner/Member completion uses the process event. Guest completion lookup follows the linked Guest contract.

Request plaintext is empty (N=0).

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | operation_id | 16 | Raw fixed bytes; nonzero |

Exact length: **17 bytes**.

### 0002 UNLOCK — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **72 bytes**, plaintext **0**; kind11 success **89 bytes**, plaintext **17**; every error **73 bytes**. Owner/Member completion uses the process event. Guest completion lookup follows the linked Guest contract.

Request plaintext is empty (N=0).

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | operation_id | 16 | Raw fixed bytes; nonzero |

Exact length: **17 bytes**.

### 0003 UNLATCH (reserved) - SecureRx request / SecureTx rejection

The opcode remains in the protocol/role namespace for future use. New execution is disabled for all roles. An authenticated Owner/Member with a valid empty request receives kind11 result06 ROLE_NOT_AUTHORIZED (N1/frame73); malformed nonempty payload receives01. There is no reservation, operation ID, motor motion or persistent mutation. Internal latch movement for policy-enabled UNLOCK and the existing calibration trial does not dispatch0003. Guest execute receives authenticated06 before counter writes. Matching historical action03 lookup reports unknown outcome.

Request plaintext is empty (N=0), frame72. Rejection plaintext:

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 06 ROLE_NOT_AUTHORIZED |

Exact length: **1 bytes**.

### 0010 STATUS — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **72 bytes**, plaintext **0**; kind11 success **78 bytes**, plaintext **6**; every error **73 bytes**. Exact length; failures use one result byte

Request plaintext is empty (N=0).

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | lock | 1 | 02 CLP completely locked / 03 CULP completely unlocked / 04 JLP just locked / 05 JULP just unlocked / FF unavailable |
| 2 | door | 1 | 00 open / 01 closed / FF disabled or unavailable |
| 3 | process | 1 | 00 running / 01 idle / FF unavailable; current observer uses lockingFlag |
| 4 | battery_percent | 1 | 0..100 decimal / FF unavailable |
| 5 | calibration | 1 | 02 success / 03 encoder failure / 04 door-sensor failure / 05 trial failure / 06 memory failure / FF unavailable |

Exact length: **6 bytes**.

### 0011 GET_CONFIG — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **72 bytes**, plaintext **0**; kind11 success **96 bytes**, plaintext **24**; every error **73 bytes**. Exact length; failures use one result byte

Request plaintext is empty (N=0).

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | door_sensor | 1 | 00/01 |
| 2 | latch_enabled | 1 | 00/01; selects JULP05 when00 / CULP03 when01; never dispatches0003 |
| 3 | duration_seconds | 1 | Unsigned0..255 |
| 4 | L | 1 | 1..19 decimal |
| 5 | name/tail | 19 | Printable ASCII20..7E through L; unused bytes zero |

Exact length: **24 bytes**.

### 0020 SET_DOOR_SENSOR — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **73 bytes**, plaintext **1**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | value | 1 | 00/01 |

Exact length: **1 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0021 SET_LATCH_ENABLED — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **73 bytes**, plaintext **1**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | value | 1 | 00/01 |

Exact length: **1 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0022 SET_UNLATCH_TIME — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **73 bytes**, plaintext **1**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | seconds | 1 | Unsigned0..255; adapter success required |

Exact length: **1 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0023 SET_DEVICE_NAME — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **92 bytes**, plaintext **20**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | L | 1 | 1..19 decimal |
| 1 | name/tail | 19 | Printable ASCII20..7E through L; unused bytes zero |

Exact length: **20 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0030 CALIBRATION_START — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **72 bytes**, plaintext **0**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Same initiating live context supervises calibration; BUSY on interlock, STATE_CONFLICT if already owned

Request plaintext is empty (N=0).

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0031 CALIBRATION_ENCODER_STEP — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **73 bytes**, plaintext **1**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Only the context that successfully started calibration; invalid state STATE_CONFLICT

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | step | 1 | 02 CLP completely locked / 03 CULP completely unlocked (home) / 04 JLP just locked / 05 JULP just unlocked |

Exact length: **1 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

CULP/home03 must precede other encoder steps. Sampling/home must succeed; steps stage data only. Required encoder positions and enabled door samples are validated by explicit0034 FINISH, which alone trials/saves.0033 cancels. STATUS polling is pure observation.

### 0032 CALIBRATION_DOOR_STEP — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **73 bytes**, plaintext **1**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Only the context that started calibration; sensor-step UI workflow needs hardware integration

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | step | 1 | 02 widely open / 03 ajar / 04 closed; configured door sensor must be enabled and read successfully |

Exact length: **1 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0033 CALIBRATION_STOP — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **72 bytes**, plaintext **0**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. STOP/CANCEL only, no trial/validation/save; requires the owning context; safe shutdown on lifecycle loss

Request plaintext is empty (N=0).

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0034 CALIBRATION_FINISH — SecureRx request / SecureTx response

Authority: Owner/Member mode00; same live context that successfully STARTed. Kind10 request **72 bytes**, plaintext **0**; kind11 processed response **74 bytes**, plaintext **2**; application error **73 bytes**, plaintext **1**. Any admitted owned FINISH attempt ends supervision; malformed/cross-context rejection does not alter the originating workflow. Exact immediate ciphertext duplicate returns cached response without another trial/save. Fresh FINISH after completion returns STATE_CONFLICT13.

Request plaintext is empty (N=0); any extra byte is INVALID_PACKET01.

### FINISH processed response plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00: finalization processed; calibration success still requires state02 |
| 1 | calibration_state | 1 | 02 success;03 encoder/missing positions;04 required door samples/failure;05 trial failure;06 persistence failure |

Exact length: **2 bytes**.

BUSY0A/interlock or INTERNAL_ERRORFF/liveness/adapter failure is an ordinary one-byte error with no calibration tail; when no final state is available, STATUS/event observation isFF. STATUS/event observation may reportFF;00 never means a calibration state. No operation_id accompanies FINISH. Never automatically repeat an uncertain trial; use cached STATUS when safely available, and keep uncertainty if state isFF or lost across reboot/new workflow.

### 0040 SUBSCRIBE_RUNTIME — SecureRx request / SecureTx response

Authority: Owner/Member. Kind10 request **73 bytes**, plaintext **1**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. All approved state/events, not per-user authorization; SecureTx CCCD still required

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | enabled | 1 | 00/01 |

Exact length: **1 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 0100 ADD_MEMBER — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **124 bytes**, plaintext **52**; kind11 success **77 bytes**, plaintext **5**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | member_id | 16 | Raw fixed bytes; nonzero |
| 16 | K_member | 32 | Independent nonzero OS-CSPRNG credential |
| 48 | initial_key_version | 4 | BE32, 1 |

Exact length: **52 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | record_revision | 4 | BE32, 1 |

Exact length: **5 bytes**.

### 0101 ADD_GUEST — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **125 bytes**, plaintext **53**; kind11 success **77 bytes**, plaintext **5**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | guest_id | 16 | Raw fixed bytes; nonzero |
| 16 | K_guest | 32 | Independent nonzero OS-CSPRNG credential |
| 48 | reserved | 1 | Send 00; previous values are ignored |
| 49 | initial_key_version | 4 | BE32, 1 |

Exact length: **53 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | record_revision | 4 | BE32, 1 |

Exact length: **5 bytes**.

### 0102 DISABLE_USER — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **93 bytes**, plaintext **21**; kind11 success **77 bytes**, plaintext **5**; every error **73 bytes**. No wrap; disable preserves role/credential but enabled0; revoke keeps tombstone/ID/version/revision and invalidates credential; no ENABLE or ID reuse

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | role | 1 | 00 Member / 01 Guest |
| 1 | user_id | 16 | Target ID |
| 17 | expected_revision | 4 | BE32, current authoritative revision |

Exact length: **21 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | committed_revision | 4 | BE32, previous+1 |

Exact length: **5 bytes**.

### 0103 REVOKE_USER — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **93 bytes**, plaintext **21**; kind11 success **77 bytes**, plaintext **5**; every error **73 bytes**. No wrap; disable preserves role/credential but enabled0; revoke keeps tombstone/ID/version/revision and invalidates credential; no ENABLE or ID reuse

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | role | 1 | 00 Member / 01 Guest |
| 1 | user_id | 16 | Target ID |
| 17 | expected_revision | 4 | BE32, current authoritative revision |

Exact length: **21 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | committed_revision | 4 | BE32, previous+1 |

Exact length: **5 bytes**.

### 0104 ROTATE_MEMBER — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **133 bytes**, plaintext **61**; kind11 success **81 bytes**, plaintext **9**; every error **73 bytes**. Preserves role/enabled, Guest counter and receipt; no reenable; invalidates affected contexts

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | role | 1 | 00 matching opcode |
| 1 | user_id | 16 | Existing immutable ID |
| 17 | new_key | 32 | Nonzero independent credential, different from old |
| 49 | expected_version | 4 | BE32, current |
| 53 | new_version | 4 | BE32, expected+1 |
| 57 | expected_revision | 4 | BE32, current |

Exact length: **61 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | committed_version | 4 | BE32, previous+1 |
| 5 | committed_revision | 4 | BE32, previous+1 |

Exact length: **9 bytes**.

### 0105 ROTATE_GUEST — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **133 bytes**, plaintext **61**; kind11 success **81 bytes**, plaintext **9**; every error **73 bytes**. Preserves role/enabled, Guest counter and receipt; no reenable; invalidates affected contexts

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | role | 1 | 01 matching opcode |
| 1 | user_id | 16 | Existing immutable ID |
| 17 | new_key | 32 | Nonzero independent credential, different from old |
| 49 | expected_version | 4 | BE32, current |
| 53 | new_version | 4 | BE32, expected+1 |
| 57 | expected_revision | 4 | BE32, current |

Exact length: **61 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | committed_version | 4 | BE32, previous+1 |
| 5 | committed_revision | 4 | BE32, previous+1 |

Exact length: **9 bytes**.

### 0106 ROTATE_OWNER — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **116 bytes**, plaintext **44**; kind11 success **81 bytes**, plaintext **9**; every error **73 bytes**. Terminal response under old session keys; persist replacement before request; reauthenticate new credential after durable acceptance

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | new_key | 32 | Independent nonzero key, different from old |
| 32 | expected_version | 4 | BE32, current |
| 36 | new_version | 4 | BE32, expected+1 |
| 40 | expected_revision | 4 | BE32, current |

Exact length: **44 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | committed_version | 4 | BE32, previous+1 |
| 5 | committed_revision | 4 | BE32, previous+1 |

Exact length: **9 bytes**.

### 0107 LIST_USERS — Owner only, SecureRx/SecureTx

Request N=2/frame74; success N=8+35*count/frame80+35*count (80/115/150/185); error N=1/frame73.

| Offset | Request field | Size | Encoding / validation |
| ---: | --- | ---: | --- |
| 0 | cursor | 2 | BE16, 0..15 |

| Offset | Success field | Size | Encoding / validation |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | cursor | 2 | BE16, echoed request |
| 3 | next_cursor | 2 | BE16, next scanned slot or FFFF=end |
| 5 | total | 2 | BE16, occupied slots including tombstones, 0..16 |
| 7 | count | 1 | 0..3 |
| 8+35*i | entry | 35 | User metadata layout in C; i=0..count-1 |

Owner is excluded. Tombstones are included; enabled00 alone does not distinguish disable/revoke. Pages are not an atomic snapshot. Stop at next_cursor=FFFF; never send FFFF as a request cursor.

### 0108 USER_STATUS — SecureRx request / SecureTx response

Authority: Owner. Kind10 request **89 bytes**, plaintext **17**; kind11 success **108 bytes**, plaintext **36**; every error **73 bytes**. Exact length; failures use one result byte

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | role | 1 | 00/01/02 (Owner allowed here) |
| 1 | user_id | 16 | Existing target ID |

Exact length: **17 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |
| 1 | role | 1 | 00 Member / 01 Guest; USER_STATUS may include Owner02 |
| 2 | user_id | 16 | Raw ID |
| 18 | key_version | 4 | BE32 |
| 22 | record_revision | 4 | BE32 |
| 26 | enabled | 1 | 00/01 |
| 27 | reserved | 1 | 00 |
| 28 | execution_counter | 8 | BE64; Member/Owner0 |

Exact length: **36 bytes**.

### 0109 FACTORY_RESET — SecureRx request / SecureTx response

The request body is mandatory. An empty body returns authenticated `01 INVALID_PACKET`. Copy the 16 raw epoch bytes from offsets 104–119 of the verified Owner AuthTx Challenge. See the [Owner Reset investigation and request checklist](OWNER_RESET_0109.md).

Authority: Owner. Kind10 request **88 bytes**, plaintext **16**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Terminal old-session response only after commit; clears Owner/users/tombstones/receipts/pending/ACK state, new epoch; retains setup/root; reconnect cannot restore old credentials

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | expected_epoch | 16 | Exactly current authenticated ownership epoch |

Exact length: **16 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.

### 010A CLAIM_ACK — SecureRx request / SecureTx response

Authority: Matching pending/final Owner. Kind10 request **104 bytes**, plaintext **32**; kind11 success **73 bytes**, plaintext **1**; every error **73 bytes**. Pending mode02 allows only this command and ends on final commit; matching mode00 retry after finalization succeeds without mutation

### Request plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | enrollment_id | 16 | Matching pending enrollment or durable final ACK ID |
| 16 | epoch | 16 | Matching authenticated ownership epoch |

Exact length: **32 bytes**.

### Success plaintext (offset0 after decryption)

| Offset | Field | Bytes | Encoding / allowed value |
| ---: | --- | ---: | --- |
| 0 | result | 1 | 00 |

Exact length: **1 bytes**.


## I. Event payloads

### Authenticated events — SecureTx, kind12/direction01

| Opcode | Name | Decrypted payload offsets / allowed values | Exact frame |
| --- | --- | --- | ---: |
| 8001 | Lock | state at0, one byte:02 CLP /03 CULP /04 JLP /05 JULP; FF frozen unavailable | 73 |
| 8002 | Door | state at0:00 open /01 closed /FF unavailable | 73 |
| 8003 | Process | operation_id16 at0; outcome:u8 at16:02 SUCCESS, 03 FAILED, 04 IN_PROGRESS | 89 |
| 8004 | Battery | percent at0:0..100 decimal, FF unavailable | 73 |
| 8005 | Calibration | state at0:02 success /03 encoder failure /04 door failure /05 trial failure /06 memory failure; FF unavailable/unknown on read failure, unwritten or undefined state | 73 |

No result byte precedes event payload. Header reference sentinel; next strict l2c sequence. Process operation ID must match accepted original context/generation. STATUS process0/1 is an observation and is not the process-event outcome enum. Calibration00 has no defined meaning; unavailable/unknown emitsFF at both boundaries.


## J. Known-answer tests

Use the exported JSON unchanged, labelled PUBLIC SYNTHETIC DESIGN FIXTURES — NEVER DEPLOY AS CREDENTIALS. Five schedules/transcripts: Owner, Member, Guest Lock/Unlock/Unlatch; nine exact AEAD frames. It includes credential fixtures, T/Start/Challenge/Proof bytes, hash/salt/PRK/four derived keys/proofs and header/nonce/plaintext/ciphertext/tag/frame bytes. Implement independent Android/iOS known-answer checks against every field and frame, not only round trips. Firmware host checks passed; mobile independent checks remain open. Claim-specific public byte-vector fixtures are not present in this JSON; do not invent or claim exported Claim vectors. Use exact F formulas/code and joint Claim tests.

No real development setup, Owner, Member, Guest, device or root credential is included. Synthetic fixture credentials must never be used for this board or shipped.
Fixture: [existing public JSON](C:/Users/Surface/Desktop/Workstation/Github/Project-Shield-ESP32/project-shield/documentation/mobile-handoff/Project-Shield-Access-V2-H1-Test-Vectors.json). Independently pass canonical Start/T/Challenge/App Proof bytes, SHA256(T), salt, HKDF Extract/Expand for all four keys, both HMAC proofs, exact nonce/AAD, AES-GCM encryption/decryption/tag and full nine frame encodings. Add rejection cases for altered tag/header/context, wrong lengths and skipped sequences. Passing round trips alone is insufficient. **TEST VECTOR — NEVER DEPLOY.** No Claim KAT is supplied or invented.

## K. Codec validation checklist

- [ ] Exact characteristic/family and whole-value length; reject offsets/prepared/long writes and trailing bytes.
- [ ] Protocol/profile/kind, canonical role/mode/auth type/action/receipt mode and boolean values.
- [ ] Trusted lock/user identity; nonzero required IDs/nonces/credential; fresh CSPRNG nonce.
- [ ] Version/revision nonzero; BE16/BE32/BE64 ranges; no wrap; pagination/name zero tail.
- [ ] Echo every Start field; verify lock proof in constant time before sending app proof.
- [ ] Match context/epoch and directional keys; header56 is AAD; tag16 authenticates before plaintext parsing.
- [ ] Strict sequence, correct reference/opcode and N; correlate response to single outstanding request.
- [ ] Success tail exact; error result only; events have no result prefix.
- [ ] Destroy session on link/context loss; exact duplicate bytes only; never reuse nonce for changed data.
- [ ] Guest proof action/counter bound; latest receipt lookup is non-actuating.
- [ ] Claim phase, enrollment, epoch, original nonce and delivery association; durable reopen before ACK.
- [ ] Every dispatch passes firmware role ceiling, even if UI offers operation.



## Calibration closure validation — 2026-10-07

The explicitly approved0034 extension closes the source/mobile-semantics blocker. This is **host/build validation, not deployed mechanical certification**. Source changes are in the primary Add-Security working checkout; this older chat worktree contains the mobile documents. The same two documents are also copied into the primary checkout.

Focused calibration checks: **5,418 assertions PASS** (2,701 actual calibration/STATUS/FINISH bodies with HAL doubles;1,422 actual authenticated session routing;1,295 existing FF boundary regression). Coverage includes repeated STATUS without trial/save/workflow change; required encoder/home and enabled door samples; missing/bad samples; trial/memory failures; cancel; interlocks; duplicate FINISH no second trial; Owner/Member access; Guest/unauthenticated/cross-context denial; disconnect/expiry/revocation safe stop; undefined states normalized toFF.

V2 core regression **275,380 assertions PASS**; native Stage5 **275,434 assertions PASS** under supported O1, including five unchanged public key schedules/nine AEAD frames. Windows Application Control blocked the latest native O2 executable; unchanged O1 suite passed without OS-policy modification. Variant counts repeat common cases and are not additive independent security proofs. Calibration structural guards28/28 and Stage5 source/config/ELF guards124/124 per profile PASS. Clean Default/Mobile builds each1232 steps PASS; final7-step rebuilds include the latest FF event invalidation. Existing SDK driver-deprecation warnings remain.

Mobile document/source checks **586/586 PASS**:26/26 commands +5/5 events,7/7 characteristics,22/22 results,60 fixed wire tables, exact crypto labels/known answers and role/lifecycle rules. Existing export/H1 checks171/171 PASS with the approved overlay; frozen H1 design, public vector JSON, GATT JSON, crypto/Claim/AccessStore/Guest accounting/motor algorithms/security/root/configuration remain unchanged. BLE router change is only explicit NULL initialization for the appended internal FINISH adapter; the Guest live gate remains0. No new app secret/invite transport/Claim vector or V1 fallback.

| Required final check | Result |
| --- | --- |
| CALIBRATION BLOCKER | CLOSED (source/host/build scope) |
| STATUS OBSERVATION ONLY | PASS |
| STATUS PHYSICAL SIDE EFFECT | NONE |
| STATUS PERSISTENT SIDE EFFECT | NONE |
| CALIBRATION START | PASS |
| CALIBRATION ENCODER STEPS | PASS |
| CALIBRATION DOOR STEPS | PASS |
| CALIBRATION FINISH | PASS —0034 |
| CALIBRATION STOP/CANCEL | PASS |
| FINAL CALIBRATION STATES | 02 /03 /04 /05 /06 /FF |
| CALIBRATION STATE00 EMITTED | NO |
| OWNER AUTHORITY | PASS |
| MEMBER AUTHORITY | PASS |
| GUEST DENIED | PASS |
| CROSS-CONTEXT FINISH DENIED | PASS |
| DISCONNECT SAFE STOP | PASS |
| CALIBRATION TESTS | 5,418 assertions PASS |
| V2 REGRESSION | PASS |
| STAGE5 REGRESSION | PASS (native O1 +124 guards per profile) |
| H1 CONSISTENCY | PASS (unchanged baseline +explicit approved0034 overlay) |
| DEFAULT PRODUCTION BUILD | PASS |
| MOBILE DEV BUILD | PASS |
| MOBILE INTEGRATION GUIDE | UPDATED |
| MOBILE WIRE REFERENCE | UPDATED |
| GATT/CONTRACT ARTIFACTS | UPDATED text/role/contract overlays; unchanged GATT JSON has no opcode catalog |
| MOBILE TEAM CAN IMPLEMENT CALIBRATION WITHOUT FIRMWARE SOURCE | YES |
| GUEST UNLOCK | Enabled in source; physical validation pending |
| COM7 FLASHED | NO |
| COM7 MUTATED | NO |

FINISH physically unlocks then locks using staged positions and the existing trial policy; configured unlatch policy may affect that validation trial. Ordinary0002 selects JULP05 or CULP03 using Latch Enabled; public0003 is reserved and denied with06. Show the explicit Finish action accordingly. Session liveness guards cannot undo a synchronous trial already started; persistence is suppressed on observed cancellation before save, and no automatic retry occurs. Existing multi-key calibration persistence is not made atomic; memory failure/power-loss hardware validation remains separate.

Current COM7 image predates this0034 source fix and was not updated here. ProtocolInfo02/profile01 is unchanged and does not advertise FINISH capability; firmware-team identification/authorized later deployment must establish the patched image before calibration integration. Never fall back to STATUS/STOP/V1 as finalization. Guest live certification, real phone/mechanical/persistence tests, invite/onboarding transport and release hardening remain open; the calibration semantics decision itself is closed.

Build evidence: Default SHA256 `348b878677d78b2e962848a45d2774d356cd760b4f0f62b18e9c7068550e577c`,1499664 bytes; Mobile Dev SHA256 `63ef9a82420e4ee15c50b31ff1e778040b46f6b1675bc876d136a78a438e3815`,1499776 bytes; both fit the0x300000 application partition. Detailed source-only results: [calibration-finish results](C:/Users/Surface/Desktop/Workstation/Github/Project-Shield-ESP32/project-shield/build/calibration-finish/results.json).
