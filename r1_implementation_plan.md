# Implementation Plan: R1 (First Usable Release)

**Status:** Draft v0.2 (2026-12-10). v0.2 records the §1.3 decisions.
**Based on:** [inventory_design.md](inventory_design.md) Draft v0.1, [inventory_requirements.md](inventory_requirements.md) Draft v0.5

This plan turns the R1 row of the design's release plan (§17) into milestones and tasks. R1 means every **(M)** requirement, done well enough that the household can rely on it every day. Section and requirement IDs (e.g. `§6.3`, `CN-5`) refer to the design and requirements documents.

---

## 1. R1 Scope

### 1.1 In R1

All (M) requirements:

| Area | Requirements |
| --- | --- |
| Platform and hosting | AR-1 – AR-10 |
| Catalog | PC-1, PC-2, PC-3 (hand entry only), PC-4 |
| Intake | IN-1, IN-2, IN-3 |
| Labels | LB-1, LB-2, LB-3 |
| Places | LC-1, LC-2, LC-4 |
| Categories | CT-1, CT-2, CT-3 |
| Consumption | CN-1, CN-2, CN-3, CN-5 |
| Bulk Items | BK-I-1, BK-I-2 |
| Moving | MV-1 |
| Low stock | LS-1, LS-2 |
| Expiration | EX-1, EX-2 |
| Alerts | NT-1 (dashboard) |
| Search and browse | SR-1, SR-2 |
| Reports | RP-1, RP-2, RP-3 |
| History | HS-1 |
| Administration | AD-1, AD-2, AD-3 |
| Non-functional | NF-1, NF-2, NF-4 (auto start, UPS monitoring), NF-5, NF-6, NF-7, NF-9 |

### 1.2 Built in R1 even though not (M)

Some (S) items are needed to run R1 safely, or cost almost nothing once the (M) work exists. This plan includes them:

| Item | Why it is in R1 |
| --- | --- |
| Basic install/upgrade script with pre-migration backup (NF-8) | We have to deploy R1 somehow, and every later release depends on upgrades preserving data. |
| Read-only Item history screen (first half of HS-2) | The data is already written for HS-1. Showing it costs one screen and lets users trace mistakes. Undo waits for R2. |
| Print jobs table (basis for LB-5) | The design routes every print through `print_jobs` (§10.3). The batch/deferred UI waits for R2. |
| Clean UPS shutdown via `upsmon` (NF-4 S) | NUT configuration only, no application code. |
| Searches and scans under 1 second (NF-3) | Checked by the NF-2 performance test we run anyway. |
| Partial (month/year) expiration dates (IN-4) | Pulled in by decision (§1.3). |
| Shelf-life default expiration (IN-5) | Pulled in by decision (§1.3). |

### 1.3 Decisions on the design's R1 candidates

The design (§17) suggests some (S) items may move into R1 if time allows. These were decided on 2026-12-10:

| Item | Decision | Reason |
| --- | --- | --- |
| Partial (month/year) expiration dates, IN-4 | **In R1** | Most cans and boxes print only month/year. Without it, users will invent a day, and the column `expires_precision` already exists. About a day of work. |
| Shelf-life default, IN-5 | **In R1** | A few lines in the intake form, once IN-4 is in. |
| Container/Location labels and scan-to-move, LB-4, MV-2 | **Deferred to R2**; revisit at the end of M0 if the printer spike goes smoothly | Scenario 1 ("scan the shelf label") depends on it, but R1 can pick the destination from a list with "recent places". |
| Live updates over SSE (§6.5) | **Deferred to R2**; dashboards refresh on open and every 60 s | SSE mainly drives notifications (NT-2, S). Polling meets NT-1. |

### 1.4 Not in R1

Everything else marked (S) or (C), as listed in §17 under R2 and Later: online UPC lookup, product merge, open/use-within, Container/Location labels and scan-to-move, split, mixed-date lots, run-out prediction, shopping list, use-first ranking, notifications and the SSE event stream, digest, filters, scheduled kit, reconciliation screen, undo, stocktake, CSV import, nested Containers in the UI, tags, spoilage report.

**The R1 database schema still includes every column and table the design defines for these** (e.g. `item_lots`, `opened_at`, `use_within_date`, `parent_item_id`, `merged_into_id`, `reporting_equivalent`, discard `reason`), so R2 needs no data migration beyond new tables.

## 2. Decisions and Inputs Needed Before or During M0

| # | Decision | Needed by | Owner |
| --- | --- | --- | --- |
| D1 | Label printer model (design risk 1). Short-list 2–3 against §10.1, buy one for the spike. | Start of M5; spike in M0 | |
| D2 | Pull-ins in §1.3: **decided 2026-12-10**. LB-4/MV-2 to be revisited after the printer spike. | End of M0 (revisit only) | |
| D3 | NAS share, protocol (SMB/NFS) and service account (risk 3) | Start of M8 | |
| D4 | Router local DNS support, else use IP or run DNS on the mini-PC (risk 2) | M0 host setup | |
| D5 | Mini-PC purchase per §3.1 (confirm "power on after AC loss" BIOS setting) | Start of M0 | |
| D6 | Who develops, and whether server and client work run in parallel (affects §4) | Start of M0 | |

## 3. Milestones

Each milestone ends with something that runs on the real mini-PC, not only on a laptop. Sizes are relative (S ≈ a few days, M ≈ 1–2 weeks, L ≈ 2–4 weeks for one developer part-time); they are for comparing milestones, not a schedule.

### M0 – Foundations and spikes (M)

Goal: the repository, the build and the host exist, and the two biggest unknowns (printer and phone scanning) are retired.

- Monorepo per §4.1: npm workspaces, TypeScript project references, ESLint/Prettier, Vitest, a CI workflow that builds and tests all packages.
- Empty `shared`, `client-core`, `server`, `web`, `mobile` packages that build and import `shared`.
- Host setup (§3.2): Debian, fixed IP, `nftables` rules, `chrony`, Caddy with `tls internal`, systemd unit for a "hello" server. Script it in `deploy/` from the start so it can be rebuilt.
- Certificate install on one Windows PC and one Android phone; draft the `/setup` page (risk 5).
- **Printer spike (D1):** render a 2×1 in monochrome PNG on the server with `@napi-rs/canvas` + `bwip-js`, print it from a throwaway Android app through the vendor SDK. Confirm QR scans reliably from the printed label.
- **Scanning spike:** `@capacitor-mlkit/barcode-scanning` with the bundled model reads UPC-A, EAN-13, EAN-8 and our QR payload on the family's actual phones, with Wi-Fi off.

Exit: CI green; `https://inventory.home.arpa/api/v1/health` answers from a PC and a phone without certificate warnings; a printed test label scans back correctly.

### M1 – Shared package and data model (M)

- `shared/units`: dimensions, conversions, reporting-unit conversion (§5.4). Full unit tests.
- `shared/ids`: Crockford Base32 encode/decode, mod-37 check character, `formatId`, `parseScan` (§5.7). Tests include the `I-03X0-4` example and transposition cases.
- `shared/dates`: effective expiration; partial dates stored as the last day of the month with `expires_precision = month`, parsed from inputs such as "11/2027" and displayed as "Nov 2027" (IN-4, §5.6); shelf-life default calculation (IN-5).
- `shared/schemas`: Zod schemas for every R1 endpoint, types via `z.infer`.
- Drizzle schema for **all** tables in §5.2 (see §1.4 above), with the shared ID sequence and FTS5 table; migration runner that takes a backup before migrating (§4.3).
- SQLite settings from §4.3; a test helper that creates a temporary database.
- Seed script with a small realistic dataset (also the start of the NF-2 generator).

Exit: `shared` coverage of units/IDs/dates near 100%; migrations create a fresh database and run idempotently.

### M2 – Core server: auth, admin and reference data (M)

- Fastify setup, error mapping, request validation from Zod, OpenAPI generation.
- Auth (§11): Argon2id, login/logout/me, cookie sessions for web, bearer tokens for mobile, rate limiting, disabled users lose sessions immediately. `inventory-admin` CLI with `create-user` and `reset-password`.
- **Cross-cutting write infrastructure (NF-5):** one write transaction per request, `version` checks returning 409 with current state, `Idempotency-Key` storage and replay, and a helper that appends `transactions` / `admin_events` rows in the same transaction. Build this before any inventory endpoint so every later endpoint uses it.
- Users (AD-1), settings (global warning window, EX-2), Categories tree with reporting unit and warning override (CT-1, AD-2), Places tree with kinds and Containers (LC-1, LC-2, AD-2), move and retire for both, rewriting `path` in one transaction.
- Products and product codes with `pack_quantity` (PC-1, PC-4).

Exit: integration tests for every endpoint above, including a 409 conflict test and an idempotent-retry test.

### M3 – Inventory operations, search and roll-ups (L)

- `GET /scan/{code}` (PC-2, LB-2): Item, Container, Location, Product or "unknown UPC".
- Intake (IN-1 – IN-3, BK-I-1): count, individual vs. one bulk Item, labeled yes/no, case UPC via `pack_quantity`, expiration with day or month precision (IN-4). Creates Items, `add` transactions and print jobs in one transaction.
- Consume whole or part in packages or a compatible unit (CN-1, §5.3); discard with reason (CN-2); adjust (CN-3); move Item or Container, one transaction per Container move (MV-1, LC-2).
- `GET /items/suggest` ordered by effective expiration (CN-5).
- `GET /items/{id}` and `/history` (HS-1).
- Place contents with `deep=true` (LC-4).
- Category roll-ups with incompatible-unit lines and in-memory cache invalidation (CT-2, CT-3, BK-I-2).
- Search with FTS5, UPC/Item ID exact match first, grouped by Product with Places (SR-1).
- Concurrency tests (§16): parallel consumes on one Bulk Item, consume past zero, retried requests.

Exit: every scenario-level operation in §8 of the requirements (except outage reconciliation) works through the API; concurrency tests pass.

### M4 – Web client (L)

- `client-core`: typed API client from shared schemas, session handling, idempotency keys, connection and "Not saved" handling shared with mobile.
- App shell with Angular Material, login, navigation.
- Administration: users, Categories, Places, Products and codes, par levels, warning windows, label template selection (AD-1 – AD-3).
- Search (SR-1), browse by Category and by Location with roll-ups (SR-2).
- Item detail with actions (consume, discard, adjust, move, reprint label) and history.
- Intake form (hand entry and USB-scanner burst detection, §7), accepting month/year or full expiration dates (IN-4) and suggesting a date from the Product's shelf life when none is entered (IN-5).
- Product form includes the default shelf life (PC-1).
- Consume without label: pick Product and Place, suggested Item pre-selected (CN-5).
- Serve as static files through Caddy (AR-4).

Exit: a household member can set up Categories and Places and run a full intake → consume → move → discard cycle from a Windows PC.

### M5 – Labels and printing (M)

Depends on D1.

- Label template JSON (size, dpi, fields), a default 2×1 in template, template management in admin (AD-3, AR-7).
- Server rendering to PNG, `GET /labels/{id}.png`, content per LB-1 using effective expiration, printed as "Exp Nov 2027" for month-precision dates.
- Print jobs: create at intake and on reprint (LB-3), `pending → printed / failed / cancelled`.
- `label-printer` Capacitor plugin for the chosen printer.
- Fallback if the printer slips: a PDF sheet of the same PNGs for a desktop printer on label stock, so R1 is not blocked.

Exit: labels printed from the phone scan back to the right Item; reprint produces the same ID.

### M6 – Android app (L)

Can start in parallel with M4 once M3 endpoints exist.

- Ionic shell, login with bearer token in secure storage, network security config trusting the local CA (§11).
- Connection indicator, heartbeat, disabled actions when offline, "Saving…" / "Not saved – Retry/Cancel" with the same idempotency key (AR-6).
- Home: Scan button plus dashboard summary.
- Scan Item label → Item screen: Consume all (1 tap + confirm), Consume some (number pad, unit preset), Move, Discard, More (adjust, reprint, history). Measure against NF-1 (≤ 3 taps, < 10 s).
- Scan UPC → intake; unknown UPC → quick new-Product form (PC-3). Expiration uses a month/year picker by default with an option for a full date (IN-4), and is pre-filled from the shelf life when the package has no date (IN-5).
- Costco-haul mode keeping destination and printer between products (scenario 1, NF-1).
- Consume without label (CN-5) and Move with destination picker plus recent places (MV-1).
- APK hosted at `/app` with minimum-version check (§8.4).

Exit: a 30-product intake and 20 consumes done by a non-developer on a real phone; NF-1 timings recorded.

### M7 – Alerts and dashboard (M)

- Par levels on Category (reporting unit) and Product (LS-1, AD-3).
- Below-par evaluation using roll-ups (LS-2); expiring list with global and nearest-ancestor Category window (EX-1, EX-2).
- `alerts` table and evaluation job (every 15 min and debounced after writes) with the in-process scheduler and persisted last-run times (§6.4).
- `GET /dashboard`: low stock, expiring, system status (backup age, UPS state). Shown in both clients (NT-1), refreshed on open and every 60 s.

Exit: setting a par above stock or an expiry inside the window shows on both dashboards within one evaluation cycle.

### M8 – Reports, exports and operations (L)

Reports and exports:

- pdfmake reports: inventory by Location and by Category (RP-1), use soon (RP-2), power-failure kit with blank "Used / removed" and "Initials" columns and spare lines per Location (RP-3).
- Full export ZIP of CSVs + JSON + README (NF-7), from the web client and nightly to the NAS.

Operations (do these **before** real household data goes in, see §5):

- Hourly online backup, integrity check, compress, copy to NAS, retention per §12.1, retry when NAS is down (NF-6 BK-1, BK-3).
- `inventory-admin restore`, `docs/restore.md`, and a restore actually performed from a NAS copy onto a scratch machine (BK-2). The automated weekly restore test from §12.2 is nice to have in R1.
- `inventory-admin backup-config` for the TLS root key and NUT config.
- NUT with `usbhid-ups`; server reads UPS state; "On battery" banner in both clients; `upsmon` low-battery shutdown (NF-4).
- `GET /system/status` and status page: version, last NAS backup (warning after 26 h), UPS, disk.
- `inventory-admin upgrade` with backup, migrate, symlink switch, health check and rollback (§15).
- `docs/runbook.md`: upgrade, restore, add a user, power outage (using the kit and keying changes back in through the normal Item screens until R2's reconciliation screen exists).

Exit: restore from NAS proven; pulled-plug test passes (§16); a dummy upgrade and rollback succeed.

### M9 – Hardening and go-live (M)

- NF-2 seed (10,000 Items, 2,000 Products, 2 years of transactions) and a 5-client load test; searches, scans and dashboard under 1 s.
- Playwright end-to-end tests for intake, consume, move, reports (§16); manual phone test script for scanning and printing.
- Security check: firewall from outside the subnet, no router forwarding, session expiry, disabled-user lockout (AR-9, NF-9).
- Requirements walk-through: tick every (M) requirement against the running system using the traceability table (design §18).
- Household pilot: one storage area (e.g. the garage) for two weeks, then a fix-up round, then all areas.
- Initial data load by hand (CSV import is R2), print and file the first power-failure kit.

Exit: all (M) requirements demonstrated; pilot issues triaged; tag `v1.0.0`.

## 4. Sequencing

```text
M0 ─► M1 ─► M2 ─► M3 ─┬─► M4 (web) ─────────┬─► M7 ─► M8 ─► M9
                      ├─► M6 (Android) ─────┤
       D1 ──spike─────┴─► M5 (labels) ──────┘
```

- This follows the design's suggested order (§17) with two changes: the **printer spike moves to M0** because it is the largest unknown, and **operations (backups, restore) must be complete before the household pilot**, even if other M8 items slip.
- With one developer, run M4 → M6 → M5 in sequence. With two, one takes the server and web (M2–M4, M7) and the other takes mobile and labels (M5, M6), meeting at M7.
- The API contract in `shared/schemas` for M3 should be written early in M3 so client work can start against it.

## 5. Go-Live Criteria

R1 is ready for household use when:

1. Every (M) requirement is demonstrated on the production mini-PC.
2. Backups have run hourly for at least a week, reached the NAS, and one has been restored successfully.
3. The pulled-plug test shows clean shutdown and automatic restart without internet.
4. Every family device has the root certificate installed and can sign in.
5. A non-developer has done a Costco-sized intake and everyday consumes on Android without help.
6. The first power-failure kit is printed and stored where the household can find it.

## 6. Points to Settle in the Design

Found while planning; none blocks starting M0.

| # | Point | Suggestion |
| --- | --- | --- |
| P1 | `reporting_equivalent` is described in §5.4 but missing from the `products` columns in §5.2. | Add it to §5.2 (nullable). |
| P2 | Crockford's mod-37 check character can be `*`, `~`, `$`, `=` or `U` (values 32–36). These are easy to misread on a small label and awkward to type from paper. | Keep them (they are part of the standard) but make sure label fonts and the kit PDF render them clearly, and accept lower-case and `u` when typed. Alternatively, skip sequence numbers whose check value is ≥ 32 (loses ~14% of the ID space, still > 900,000 IDs). |
| P3 | §17 lists "intake with labels" for R1, while Container/Location labels (LB-4) are (S). | **Done** in design v0.2 §17. |
| P4 | AD-3 asks for "units" to be configurable; the design fixes the unit list in `shared/units` and only makes the reporting unit and display noun ("can", "roll") configurable. | Confirm that this meets AD-3, or add a small table of custom count nouns. |
| P5 | The SSE stream (§6.5) is part of the core design, but only (S) features need it. | **Done** in design v0.2 §6.5 (and the §1 summary). |
