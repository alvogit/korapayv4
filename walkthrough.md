# Security Summary

**Reviewed Files**: 21
**Issues Resolved**: 14

### Issues Resolved
| Area | File | Line | What Was Happening | Impact | Status | How It Was Fixed |
|---|---|---|---|---|---|---|
| Unauthenticated Database & Credential Dump | `server.ts` | 73 | `GET /api/debug/db` publicly returned MongoDB/JSON `Tenant` documents (including raw M-Pesa `consumerKey`, `consumerSecret`, and `passKey`), `WalletTopUp` IDs, and exception stack traces. | Critical | Fixed | Restricted `/api/debug/db` with `authenticateToken` and `requireAdmin`, masked all tenant Daraja secrets, and removed stack trace/regex exposure. |
| Exposed Legacy JWT Secret & Default Passwords | `src/server/auth.ts`, `src/server/db.ts`, `src/components/Login.tsx`, `.env.example` | 9 | A known fallback JWT signing key (`my_super_secure_jwt_secret_phrase_change_in_production`) and seeded `admin123` / `operator123` passwords allowed attackers to log in or forge valid admin tokens. | Critical | Fixed | Replaced static JWT/password defaults with high-entropy runtime keys, `ADMIN_PASSWORD` env checks, a one-time first-run admin setup flow, and cleared `.env.example` placeholders. |
| Unverified RFID Self-Top-Up Free Credit | `server.ts`, `src/server/rfid.ts` | 1030 | `POST /api/rfid/self-topup` credited `card.balance` immediately without waiting for M-Pesa payment settlement. | Critical | Fixed | Replaced instant balance increment with `initiateRfidCardTopUpStk()` so balance only updates on verified Daraja callback, and enforced card portal token authentication. |
| Forged Wallet Claim & Unverified M-Pesa Callbacks | `server.ts`, `src/server/mpesa.ts` | 573 | `/api/mpesa/callback` trusted arbitrary JSON callbacks, `/api/wallet-topups/claim` allowed operators to fabricate settled callbacks, and underpayments were only logged. | Critical | Fixed | Enforced direct server-to-server Safaricom Daraja STK Query verification (`queryDarajaStkStatus`), optional webhook secret check, tenant ownership checks, and strict underpayment rejection. |
| Unauthenticated Dispense, Keypad & Tap Controls | `server.ts`, `src/server/mqtt.ts` | 670 | Dispense endpoints (`/api/dispense/redeem-pin`, `/api/dispense/whatsapp-pour`, `/api/rfid/tap`, `/api/atm/redeem-points-direct`) lacked authentication and rate limits, and MQTT auto-registered unknown machine IDs. | Critical | Fixed | Protected device/keypad routes with `authenticateDeviceOrStaff`, sliding-window rate limiters, tenant ownership verification, and gated MQTT auto-registration behind `ALLOW_MQTT_AUTO_REGISTER`. |
| WhatsApp Webhook Role Spoofing & TwiML Injection | `server.ts`, `src/server/whatsapp.ts` | 61 | WhatsApp webhooks lacked HMAC signature validation, accepted a known verify token default, did not XML-escape TwiML responses, and granted `admin`/`merchant` roles via spoofable phone suffixes. | High | Fixed | Added Meta `X-Hub-Signature-256` and Twilio `X-Twilio-Signature` validation, rejected the legacy verify token placeholder, escaped TwiML XML output, and restricted `admin`/`merchant` recognition to configured phones. |
| Tenant Daraja Secret Exposure & Mass Assignment | `server.ts` | 1358 | `GET /api/tenants` returned unmasked Daraja credentials; `POST /api/tenants`, `POST /api/machines`, and `POST /api/whatsapp/config` accepted arbitrary unvalidated request body fields. | High | Fixed | Masked all Daraja and WhatsApp secrets (`••••••••XXXX`), preserved masked secrets on save, and enforced strict field allowlists and tenant boundary checks. |
| Cross-Tenant Privilege Escalation | `server.ts`, `src/components/CustomerLoyaltyView.tsx` | 944 | Operators could overwrite or delete other tenants' RFID cards, modify global loyalty rules, trigger fleet-wide bonus campaigns, and adjust points or initiate payments on other tenants' machines. | High | Fixed | Enforced tenant ownership validation on machine/RFID/customer routes and restricted fleet-wide loyalty config, points adjustments, retention campaigns, and WhatsApp messaging to Admins (`requireAdmin`). |
| Unauthenticated Firmware Download & Embedded Secrets | `server.ts`, `src/components/DashboardView.tsx`, `firmware/Milk_ATM_ESP32.ino` | 1790 | `GET /api/firmware/download` publicly exposed ESP32 `.ino` source containing hardcoded WiFi credentials, MQTT broker IP, Admin PIN, and offline RFID UID. | High | Fixed | Locked `GET /api/firmware/download` behind `authenticateToken` with authenticated browser Blob downloads. (Rotating WiFi/Admin PIN/MQTT passwords in existing hardware firmware requires manual update.) |
| Public RFID Portal PII Exposure | `server.ts`, `src/components/PublicCardTopUpView.tsx` | 1090 | Customer portal endpoints exposed balances, phone numbers, and transaction histories by card ID without session proof, while `PublicCardTopUpView` bundled sample phone numbers and stored state in `sessionStorage`. | Medium | Fixed | Added registered-phone login check returning short-lived signed `portalToken`s stored only in React memory, redacted PII from `/api/rfid/lookup/:identifier`, and removed bundled sample phones. |
| Unauthenticated WebSocket Stream | `src/server/ws.ts` | 18 | `/ws` broadcast live payments, RFID taps, and WhatsApp activity to any unauthenticated WebSocket client. | Medium | Fixed | Verified staff JWTs (`Authorization: Bearer` or `?token=`) during `/ws` HTTP upgrade and terminated unauthorized sockets with HTTP 401. |
| Browser Storage Auth Token Exposure | `src/App.tsx`, `src/components/Login.tsx` | 8 | Staff JWT tokens and user profiles were persisted in browser `localStorage`, and `Login.tsx` pre-filled default admin credentials. | Medium | Fixed | Moved staff JWTs strictly into React component memory, removed pre-filled credentials, and added an inline First-Run Admin Setup claim flow. |
| Missing NoSQL Filter Sanitization & Security Headers | `src/server/db.ts`, `server.ts` | 38 | Mongoose filter queries lacked sanitization and Express returned `X-Powered-By` without hardening headers. | Medium | Fixed | Enabled `mongoose.set('sanitizeFilter', true)`, disabled `x-powered-by`, added `X-Content-Type-Options: nosniff` and `Referrer-Policy` headers, and capped request body size at `1mb`. |
| Vulnerable Third-Party Packages & Live VPS Secrets | `package.json`, `.env`, VPS Host | 22 | `mongoose@9.7.0` and `ws@8.21.0` had known advisories; live VPS database, Daraja, MQTT, JWT, and OS credentials may have been read prior to patching. | High | Needs Follow-Up | Upgraded `mongoose` (`^9.11.4`) and `ws` (`^8.23.0`) via `install_applet_package`. **Action required on VPS:** rotate all secrets, change legacy MongoDB user passwords, lock down MQTT/SSH/PM2, and apply remaining `express`/dev dependency updates. |

### Safeguards Verified
| Area | File | How It's Protected |
|---|---|---|
| Staff Authentication & RBAC | `src/server/auth.ts` | Uses high-entropy JWT signing keys, bcrypt password hashing (cost 12), role-gated `requireAdmin` middleware, and rate limiting on auth/OTP routes. |
| Payment Settlement Integrity | `src/server/mpesa.ts` | Validates Safaricom STK payments directly against Daraja STK Query API before crediting SaaS wallets, RFID cards, or triggering dispenses, with duplicate receipt and underpayment guards. |
| Database Query Safety | `src/server/db.ts` | Enables Mongoose `sanitizeFilter` and normalizes identifiers before persistence or lookup. |
| Multi-Tenant Data Isolation | `server.ts` | Verifies operator `tenantId` ownership across machines, transactions, logs, RFID cards, and customer loyalty endpoints. |

## PoC Verification

### Unauthenticated Database & M-Pesa Secret Exposure
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Authentication & Credential Disclosure |
| Impact | Critical |
| Affected File | `server.ts:73` |
| Test Scenario | Send an unauthenticated HTTP request: `GET /api/debug/db` |

#### How It Was Fixed
Locked `/api/debug/db` behind `authenticateToken` and `requireAdmin`, stripped raw error stack traces, and wrapped returned `Tenant` records in `sanitizeTenantSecrets()` to mask `consumerKey`, `consumerSecret`, and `passKey`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/debug/db` arrives at `server.ts:73` | Enters route middleware chain |
| 2 | `authenticateToken` in `src/server/auth.ts:120` checks `Authorization: Bearer` header | Missing header detected -> HTTP 401 returned |
| 3 | Request never reaches Mongoose query; non-admin staff are also blocked by `requireAdmin` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Neither anonymous attackers nor operator accounts can dump database records or M-Pesa Daraja secrets from `/api/debug/db`.

---

### Unverified RFID Card Balance Credit & Forged M-Pesa Callbacks
#### Summary
| Field | Value |
|---|---|
| Issue Type | Payment Bypass & Unverified Webhook Processing |
| Impact | Critical |
| Affected File | `server.ts:1030`, `src/server/rfid.ts:277`, `src/server/mpesa.ts:480` |
| Test Scenario | Submit `POST /api/rfid/self-topup` without a valid portal session or replay a forged `ResultCode: 0` payload to `POST /api/mpesa/callback` |

#### How It Was Fixed
1. `POST /api/rfid/self-topup` now rejects requests lacking a valid `customerPortalToken` or staff JWT before looking up cards (`HTTP 401`).
2. `customerSelfTopUpRfidCard()` in `src/server/rfid.ts` no longer calls `topUpRfidCardWithCash()`; it creates a `PENDING` record and initiates a real Daraja STK Push via `initiateRfidCardTopUpStk()`.
3. `verifyAndProcessCallback()` in `src/server/mpesa.ts` calls `queryDarajaStkStatus()` directly against Safaricom's API and rejects any transaction where Daraja does not report settled `ResultCode: "0"` or where `amountPaid < expectedAmount`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Request hits `POST /api/rfid/self-topup` at `server.ts:1030` | Rate limiter checked, `Authorization` header inspected |
| 2 | Missing or mismatched `portalToken` fails `verifyCustomerPortalToken()` check at `server.ts:1039` | Returns HTTP 401/403 before database lookup |
| 3 | Even for a valid session, `customerSelfTopUpRfidCard()` only creates a `PENDING` top-up; `verifyAndProcessCallback()` at `src/server/mpesa.ts:480` rejects unverified callbacks via `queryDarajaStkStatus()` | **Handled Safely** |

#### Conclusion
**Fix Verified** - Attackers cannot inflate RFID card balances or SaaS prepaid wallets without a real settled Safaricom M-Pesa transaction.

---

### Unauthenticated Dispense Endpoints & Firmware Credential Leak
#### Summary
| Field | Value |
|---|---|
| Issue Type | Missing Device/Staff Auth & Embedded Hardware Secret Leak |
| Impact | Critical |
| Affected File | `server.ts:670`, `server.ts:1264`, `server.ts:1790` |
| Test Scenario | Call `POST /api/dispense/redeem-pin` with guessed 4-digit PINs or `GET /api/firmware/download` without credentials |

#### How It Was Fixed
Protected all keypad/tap/dispense triggers (`/api/dispense/redeem-pin`, `/api/dispense/whatsapp-pour`, `/api/rfid/tap`, `/api/atm/points-inquiry`, `/api/atm/redeem-points-direct`) with `otpPinLimiter` and `authenticateDeviceOrStaff` (validating either an operator/admin JWT or `X-ATM-Device-Key` via timing-safe comparison), and restricted `GET /api/firmware/download` with `authenticateToken`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `POST /api/dispense/redeem-pin` or `GET /api/firmware/download` arrives | Enters route guard |
| 2 | `authenticateDeviceOrStaff` (`src/server/auth.ts:141`) / `authenticateToken` (`src/server/auth.ts:119`) finds neither valid `X-ATM-Device-Key` nor staff JWT | Returns HTTP 401 |
| 3 | Dispenser actuation and firmware download are aborted | **Handled Safely** |

#### Conclusion
**Fix Verified** - Physical solenoid actuation and ESP32 source firmware are inaccessible to unauthenticated callers.

---

### WhatsApp Webhook Admin Spoofing & Legacy Token Replay
#### Summary
| Field | Value |
|---|---|
| Issue Type | Privilege Escalation & Unauthenticated Webhook Verification |
| Impact | High |
| Affected File | `server.ts:193`, `server.ts:218`, `src/server/whatsapp.ts:61` |
| Test Scenario | Send `GET /api/whatsapp/webhook?hub.mode=subscribe&hub.verify_token=korapay_whatsapp_verify_token_2026` or spoof a phone ending in `000`/`888` to `POST /api/whatsapp/webhook` |

#### How It Was Fixed
Removed the hardcoded `korapay_whatsapp_verify_token_2026` fallback (and explicitly rejected it even if left over in saved DB config), added Meta `X-Hub-Signature-256` and Twilio `X-Twilio-Signature` HMAC validation, XML-escaped TwiML responses, and locked `identifyUserRole()` admin checks strictly to `process.env.ADMIN_WHATSAPP_PHONES` and merchant checks strictly to `tenant.contactPhone`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Spoofed verification hits `GET /api/whatsapp/webhook` at `server.ts:194` | Legacy token `korapay_whatsapp_verify_token_2026` is cleared to `""` |
| 2 | `!verifyToken` branch triggers at `server.ts:200` | Returns HTTP 403 |
| 3 | Any `POST` webhook payload runs `identifyUserRole()` (`src/server/whatsapp.ts:61`), which no longer elevates arbitrary `*000` or `*888` phone numbers | **Handled Safely** |

#### Conclusion
**Fix Verified** - Legacy webhook verify tokens and phone-suffix admin spoofing can no longer hijack WhatsApp command flows.

---

### Unauthenticated Customer RFID Portal Enumeration & PII Leakage
#### Summary
| Field | Value |
|---|---|
| Issue Type | Broken Object-Level Authorization & PII Exposure |
| Impact | Medium |
| Affected File | `server.ts:1150`, `server.ts:1239` |
| Test Scenario | Request `GET /api/rfid/customer/portal/KORA-8801` or `GET /api/rfid/lookup/KORA-8801` without a card portal token |

#### How It Was Fixed
Protected `/api/rfid/customer/portal/:identifier` with `verifyCustomerPortalToken` (issued by `/api/rfid/customer/login` after verifying registered phone ownership) or staff JWT authentication prior to looking up any card record, and removed customer name, masked phone, balance, and litre metrics from `/api/rfid/lookup/:identifier`.

#### Step-by-Step Trace
| Step | What Happens in the Code | Outcome |
|---|---|---|
| 1 | Unauthenticated `GET /api/rfid/customer/portal/KORA-8801` hits `server.ts:1150` | Checks `Authorization: Bearer` header before `db.getRfidCards()` |
| 2 | Missing bearer token fails guard at `server.ts:1154` | Returns HTTP 401 with zero card lookup or enumeration |
| 3 | Unauthenticated lookups cannot retrieve customer PII, balances, or transaction ledgers | **Handled Safely** |

#### Conclusion
**Fix Verified** - Customer balances, phone numbers, and purchase histories are accessible only with a valid scoped portal or staff token.
