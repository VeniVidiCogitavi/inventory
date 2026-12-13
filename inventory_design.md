# Design for the Household Inventory Management Tool

**Status:** Draft v0.2 (2026-12-10). v0.2 records the R1 scope decisions in §6.5 and §17.
**Based on:** [inventory_requirements.md](inventory_requirements.md) Draft v0.5

This document describes how the tool will be built to meet the requirements. Requirement IDs (e.g. `AR-3`, `CT-3`) refer to the requirements document. Section 18 maps every requirement to the part of this design that covers it.

---

## 1. Design Summary

| Concern | Decision |
| --- | --- |
| Server hardware | Fanless mini-PC, Intel N100/N150 class, 8 GB RAM, 256–512 GB NVMe SSD, Gigabit Ethernet, on the household UPS (USB) |
| Server OS | Debian stable, no desktop environment |
| Server software | Node.js LTS + TypeScript, Fastify HTTP framework, run by systemd |
| Database | SQLite in WAL mode on the local SSD, accessed with `better-sqlite3` and Drizzle ORM |
| API | JSON REST over HTTPS (`/api/v1`), plus a Server-Sent Events stream for live updates (from R2; R1 polls, §6.5) |
| HTTPS | Caddy reverse proxy with its built-in local certificate authority |
| Web client | Angular (standalone components, signals) with Angular Material, served by the server |
| Android app | Ionic + Capacitor + Angular; ML Kit barcode scanning; label printer via a custom Capacitor plugin |
| Shared code | npm-workspaces monorepo; one `shared` package (types, Zod schemas, units, ID rules) used by all three parts |
| Labels | Unique Item IDs in Crockford Base32 with a check character, printed as QR codes |
| Reports | PDFs generated on the server with pdfmake |
| Backups | SQLite online backup every hour, copied to the NAS; 30+ days retained |
| UPS | Network UPS Tools (NUT) with the `usbhid-ups` driver |

The main choices are explained in the sections below. Alternatives considered are noted where the choice was close.

## 2. System Overview

```
                        Home network (no internet required)
 ┌──────────────────────────────────────────────────────────────────────────┐
 │                                                                          │
 │  Windows PCs (browser)            Android phones (Ionic/Capacitor app)   │
 │   Angular web client               camera scanning, label printing       │
 │          │                                   │          │ Bluetooth/Wi-Fi │
 │          │ HTTPS                       HTTPS │          ▼                 │
 │          │                                   │    Portable label printer  │
 │          ▼                                   ▼                            │
 │  ┌───────────────────────── Mini-PC (Debian) ──────────────────────────┐ │
 │  │  Caddy (TLS, local CA) ──► inventory-server (Node.js/TypeScript)     │ │
 │  │                              ├─ REST API + SSE events                │ │
 │  │                              ├─ Domain services                      │ │
 │  │                              ├─ Job scheduler (alerts, backups, PDFs)│ │
 │  │                              └─ SQLite (WAL) on local SSD            │ │
 │  │  NUT (upsd/upsmon) ◄── USB ── UPS                                    │ │
 │  └─────────────────────────────────┬────────────────────────────────────┘ │
 │                                    │ SMB/NFS                              │
 │                                    ▼                                      │
 │                     NAS: backups, exports, power-failure kit PDFs         │
 └──────────────────────────────────────────────────────────────────────────┘
          ┆ optional, outbound only: UPC lookup, SMTP for email digests
          ▼
       Internet
```

The server is the single source of truth. Both clients are thin: they hold no inventory data that the server has not confirmed (AR-6). Nothing on the internet is needed to start, run or use the tool (AR-2, G4); the only outbound calls are optional UPC lookups (PC-3) and email (NT-3), and both fail quietly.

## 3. Hardware and Host Setup

### 3.1 Server hardware (AR-1)

The scale targets (NF-2: 10,000 Items, 2,000 Products, 15 users, 5 concurrent clients) are small. A rough sizing:

- Database: ~10,000 Items and ~2,000 Products is a few MB. Transactions add roughly 50–150 MB per year even with heavy use.
- Memory: Node.js server ~150–300 MB; Caddy ~50 MB; OS ~300 MB.
- CPU: work is dominated by PDF generation and label rendering, a few seconds at most.

**Recommended specification:** Intel N100 or N150 (4 cores), 8 GB RAM, 256 GB NVMe SSD (512 GB if the price difference is small), Gigabit Ethernet, at least one free USB port for the UPS, fanless or near-silent. This leaves a wide margin and is inexpensive. A model with a BIOS setting for "power on after AC loss" is required (NF-4).

### 3.2 Host configuration

- **OS:** Debian stable, minimal install, automatic security updates (`unattended-upgrades`) applied only when the internet is available.
- **Network:** fixed IP via a DHCP reservation on the router. Hostname `inventory.home.arpa`, added to the router's local DNS if it supports it. The TLS certificate also covers the fixed IP so clients can use the IP if local DNS is not available.
- **Firewall:** `nftables` allows inbound 443 (and 80 for redirect) from the home subnet only, plus SSH from the home subnet. The router must not forward any port to the server (AR-9).
- **Time:** the hardware clock keeps time when the internet is down; `chrony` syncs when it is up. All timestamps are stored in UTC and shown in local time.
- **Services (systemd):** `caddy`, `inventory-server`, `nut-server`, `nut-monitor`, a mount unit for the NAS share. All start at boot and need no internet (NF-4).

## 4. Technology Stack and Code Organization (AR-10)

### 4.1 Repository layout

One npm-workspaces monorepo, so the three parts always build against the same shared types:

```
inventory/
├─ packages/
│  ├─ shared/          # Pure TypeScript, no framework: used by server, web and mobile
│  │   ├─ schemas/     #   Zod schemas for every API request/response
│  │   ├─ units/       #   unit definitions and conversion
│  │   ├─ ids/         #   Item ID encoding, check character, scan-code parsing
│  │   └─ dates/       #   partial expiration dates
│  └─ client-core/     # Angular library: API client, auth, event stream, state stores
├─ apps/
│  ├─ server/          # Fastify + Drizzle + SQLite
│  ├─ web/             # Angular + Angular Material (desktop-oriented)
│  └─ mobile/          # Ionic + Capacitor + Angular (scan-oriented)
│      └─ plugins/label-printer/   # Capacitor plugin wrapping the printer SDK
├─ deploy/             # systemd units, Caddyfile, NUT config, install/upgrade scripts
└─ docs/               # requirements, this design, restore procedure
```

- **Zod schemas are the contract.** The server validates every request with them, and TypeScript types are derived from them (`z.infer`), so the server and clients cannot drift apart. The OpenAPI description is generated from the same schemas for reference.
- **`client-core`** holds everything both clients need apart from screens: the typed API client, login/session handling, the SSE connection, idempotency keys, and signal-based stores for the dashboard and alerts.

### 4.2 Why separate web and Android shells

One Ionic app could in principle serve both the browser and Android. It is not chosen because the two clients have different jobs: the web client is used at a desk with a mouse for administration, reports and large tables (AR-4), while the Android app is a scan-first tool used one-handed at the shelf (AR-5, NF-1). Sharing `shared` and `client-core` gives most of the reuse with screens that suit each job.

### 4.3 Server framework and database choices

- **Fastify** over Express for built-in schema validation hooks and good TypeScript support. NestJS was considered (its structure resembles Angular) but adds weight a household project does not need.
- **SQLite over PostgreSQL.** At this scale SQLite is fast, and it has no separate database server to install, tune or upgrade, which matters for NF-8 (a household member can maintain it). It serializes writes, which makes NF-5 simpler to guarantee. Online backups are a single API call. Settings: `journal_mode=WAL`, `synchronous=FULL`, `foreign_keys=ON`, `busy_timeout=5000`.
- **Drizzle ORM** for typed queries and versioned SQL migrations that run automatically at server start (after a pre-migration backup).

## 5. Domain Model

### 5.1 Entities

```
Category (tree) 1───* Product 1───* ProductCode (UPC)
                        │
                        1
                        │
                        *
Place (tree: locations and containers) 1───* Item 1───* ItemLot (optional, mixed dates)
                                              │
                                              *───1 Label (printed instances)
Transaction (append-only, references Item / Product / Places / User)
User, Session, Setting, ParLevel, Alert, PrintJob, StocktakeSession, Report
```

### 5.2 Tables

Abbreviated; every table also has `created_at`, `updated_at` and, where it can be edited concurrently, a `version` integer.

**categories** — `id`, `parent_id`, `name`, `path` (materialized path, e.g. `/3/17/42/`), `reporting_unit`, `expiry_warning_days` (nullable override, EX-2), `retired_at`.

**products** — `id`, `name`, `brand`, `description`, `category_id`, `package_size`, `package_unit`, `default_shelf_life_days`, `usual_store`, `merged_into_id`, `retired_at`.

**product_codes** — `code` (UPC/EAN, unique), `product_id`, `pack_quantity` (default 1). A Product may have several codes because packaging changes over time. `pack_quantity` lets a case's own UPC mean "12 of this Product", so scanning a case barcode creates a Bulk Item directly.

**places** — `id`, `parent_id`, `kind` (`area` | `unit` | `position` | `container`), `name`, `path`, `label_code` (nullable), `retired_at`. Locations and Containers share one table and one tree:

- A Container is a Place whose `kind` is `container`. Its parent is a Location (or, later, another Container, LC-3). The UI does not offer nesting in release 1, but the model allows it.
- Moving a Container changes only its `parent_id` (and the paths below it); its Items follow automatically (LC-2).
- "Everything in a Location, including sub-locations" (LC-4) is a single prefix query on `path`.
- The Area ⇒ Unit ⇒ Position kinds are labels for display; the tree can be any depth (LC-1).

**items** — `id` (integer, also the source of the Item ID), `product_id`, `place_id`, `initial_packages`, `remaining_packages` (REAL), `expires_on`, `expires_precision` (`day` | `month`), `opened_at`, `use_within_date`, `labeled` (bool), `parent_item_id` (set when split from a Bulk Item), `added_by`, `added_at`, `status` (`active` | `consumed` | `discarded`), `version`.

**item_lots** — `item_id`, `expires_on`, `expires_precision`, `remaining_packages`. Used only for a Bulk Item with mixed dates (BK-I-4). When lots exist, the Item's `expires_on` is the earliest lot's date and consumption takes from the earliest lot first.

**transactions** — see §5.5.

**par_levels** — `target_type` (`category` | `product`), `target_id`, `quantity`, `unit`, `lead_time_days` (for LS-3).

**users**, **sessions**, **settings** (key/value JSON), **alerts**, **print_jobs**, **stocktake_sessions**, **stocktake_scans**, **report_runs** — described in the sections that use them.

### 5.3 Quantities

Every Product has a package size and unit, e.g. `24 oz`, `48 each` (AA batteries), `1 lb` (loose produce, homemade goods). An Item's amount is stored once, as **`remaining_packages`**, a decimal number of packages:

| Example | Product package | Item |
| --- | --- | --- |
| One jar of sauce | 24 oz | `initial 1`, `remaining 1` |
| Costco case of sauce, 5 cans left | 24 oz | `initial 12`, `remaining 5` → 120 oz (BK-I-2) |
| Half-used 5 lb bag of rice | 5 lb | `initial 1`, `remaining 0.5` → 2.5 lb |
| 2.5 lb of homemade soup | 1 lb | `initial 2.5`, `remaining 2.5` |

Consumption can be entered in packages ("2 cans") or in any unit compatible with the package unit ("8 fl oz"); the server converts it to packages (CN-1). This one rule covers single Items, Bulk Items and partial use without special cases.

The UI shows both views where useful: "5 of 12 cans · 120 oz".

### 5.4 Units and Category roll-ups (CT-2, CT-3)

`shared/units` defines three dimensions, each with a base unit used only for arithmetic:

| Dimension | Units | Base |
| --- | --- | --- |
| Count | each (with an optional display noun such as "can", "roll") | each |
| Mass | g, kg, oz, lb | g |
| Volume | ml, l, fl oz, cup, pt, qt, gal (US) | ml |

Each Category has a **reporting unit** (e.g. `oz` for Spaghetti Sauce, `roll` for Paper Towels). A roll-up for a Category walks every active Item in its subtree:

1. Convert each Item's amount to the Category's reporting unit if the dimensions match.
2. **Incompatible units:** Items whose dimension differs from the reporting unit's are **not forced into the total.** The roll-up shows the main total in the reporting unit, then a separate line per other dimension, e.g. *"Spaghetti Sauce: 312 oz · also 3 items measured by count."* Par levels and run-out predictions use only the main total, and the Category screen warns that some stock is not included so the user can fix the Product definition.
3. **Optional bridge:** a Product may define `reporting_equivalent` (e.g. "1 package = 6 rolls") to convert between dimensions on purpose. This lets a Product sold by count roll up into a Category reported by weight, or vice versa, when the household wants it to.

The roll-up also reports Item count, nearest effective expiration, and the set of Places involved.

At this scale roll-ups are computed on request: one SQL aggregate per Product, then folded up the category tree in TypeScript. Results are cached in memory and cleared on any write that touches Items or Products. This keeps NF-3 (under 1 second) with ample margin.

### 5.5 Transactions and history (HS-1, HS-2)

Every change to inventory is written as a row in the append-only **transactions** table **in the same database transaction** as the change to the `items`/`places` rows. The `items` table is the current state; `transactions` is the history.

Columns: `id`, `recorded_at`, `occurred_at` (differs from `recorded_at` for power-failure reconciliation), `user_id`, `type`, `item_id`, `product_id`, `from_place_id`, `to_place_id`, `packages_delta`, `entered_quantity`, `entered_unit`, `reason`, `before` (JSON), `after` (JSON), `batch_id`, `reverses_id`, `idempotency_key`.

Types: `add`, `consume`, `discard`, `adjust`, `move`, `split`, `open`, `relabel`, `undo`. Moves of Containers are recorded once against the Container, not once per Item. Administration changes (Categories, Places, Products, users) are recorded in a separate `admin_events` table with the same before/after shape.

**Undo (HS-2):** a user can undo a transaction from the last 7 days (configurable) if the Item has not changed since. Undo writes a new `undo` transaction that reverses the earlier one; history is never deleted. If the Item has changed since, the UI shows the later changes and offers an Adjust instead.

### 5.6 Expiration dates (IN-4, IN-5, CN-4)

- A partial date such as "11/2027" is stored as `2027-11-30` with `expires_precision = month`, and shown as "Nov 2027". Alerts treat it as the last day of the month.
- If no date is entered and the Product has a default shelf life, the form suggests `added_at + shelf life`; the user confirms or clears it (IN-5).
- Marking an Item opened (CN-4) may set `use_within_date`. The **effective expiration** used everywhere (alerts, "use first", reports, label text) is the earlier of `expires_on` and `use_within_date`.

### 5.7 Item IDs and scan codes (LB-1 – LB-3)

- Each Item, Container and labeled Location gets an ID from a single, never-reset sequence, so retired IDs are never reused (LB-3).
- The ID is written as a type letter plus the number in **Crockford Base32**, plus one **check character**: `I` Item, `C` Container, `L` Location. Example: Item number 4,000 is `03X0` in Base32 with check character `4` (Crockford's mod-37 check), printed as **`I-03X0-4`**. Crockford Base32 avoids letters easily confused with digits (I, L, O, U), and four characters cover over a million IDs.
- The check character catches most single-character and transposition errors when IDs are typed by hand, which matters for power-failure reconciliation (RP-5).
- QR payload is the bare ID (`I03X04`). Every Item gets an ID even if it is never labeled, so unlabeled Items still appear in the power-failure kit and can be entered later.
- `shared/ids` has one `parseScan(code)` function used by both clients: all-digit codes of 8, 12 or 13 digits are UPC/EAN; codes starting with `I`, `C` or `L` with a valid check character are internal labels; anything else is rejected with a clear message.

## 6. Server Design

### 6.1 Modules

```
apps/server/src/
├─ http/          Fastify setup, auth hook, error mapping, SSE endpoint
├─ modules/
│  ├─ catalog/    Products, codes, UPC lookup, merge
│  ├─ items/      intake, consume, discard, adjust, open, split, move
│  ├─ places/     Location/Container tree
│  ├─ categories/ Category tree, roll-ups
│  ├─ alerts/     low stock, expiry, run-out prediction, digests
│  ├─ labels/     label rendering, print jobs
│  ├─ reports/    PDF/CSV generation, power-failure kit, reconciliation
│  ├─ stocktake/
│  ├─ admin/      users, settings, import/export
│  └─ system/     backups, UPS status, health, version
├─ db/            Drizzle schema, migrations, connection
└─ jobs/          in-process scheduler (cron expressions, persisted last-run times)
```

Each module exposes routes and a service. Routes only validate and call the service; services own the database transaction and write the transaction rows.

### 6.2 API overview

All endpoints are under `/api/v1`, JSON, authenticated. Representative endpoints:

| Area | Endpoints |
| --- | --- |
| Auth | `POST /auth/login`, `POST /auth/logout`, `GET /auth/me` |
| Scan | `GET /scan/{code}` → returns the Item, Container, Location or Product the code refers to, or "unknown UPC" with optional online suggestion |
| Products | `GET/POST /products`, `GET/PATCH /products/{id}`, `POST /products/{id}/merge` |
| Items | `POST /items/intake` (one Product, count, bulk or individual, labels yes/no), `GET /items/{id}`, `POST /items/{id}/consume`, `/discard`, `/adjust`, `/open`, `/move`, `/split`, `GET /items/{id}/history` |
| Pick for consume | `GET /items/suggest?productId=&placeId=` → Items ordered by effective expiration (CN-5) |
| Places | `GET /places/tree`, `POST/PATCH /places`, `POST /places/{id}/move`, `GET /places/{id}/contents?deep=true` |
| Categories | `GET /categories/tree?rollup=true`, `POST/PATCH /categories` |
| Search | `GET /search?q=&filters…` |
| Dashboard | `GET /dashboard` → low stock, expiring, use first, system status |
| Alerts | `GET /alerts?since=` |
| Shopping list | `GET /shopping-list?groupBy=store` |
| Labels | `POST /print-jobs`, `GET /print-jobs?status=pending`, `GET /labels/{id}.png` |
| Reports | `POST /reports/{type}` → PDF/CSV; `GET /reports/latest/power-failure-kit` |
| Reconciliation | `POST /reconcile` (batch of hand-recorded changes) |
| Stocktake | `POST /stocktakes`, `POST /stocktakes/{id}/scans`, `POST /stocktakes/{id}/resolve` |
| Undo | `POST /transactions/{id}/undo` |
| Admin | users, settings, par levels, label templates, CSV import, full export |
| System | `GET /system/status` (version, backups, UPS, disk), `GET /events` (SSE) |

### 6.3 Concurrency and data integrity (NF-5, AR-6)

Three mechanisms together guarantee that concurrent edits never corrupt data or silently lose a change:

1. **One database transaction per request.** Every mutating request runs inside a single SQLite write transaction that updates current state and appends the history row. Either both happen or neither does. SQLite allows only one writer at a time, so writes cannot interleave.
2. **Optimistic version checks.** Edits to an Item, Product, Place or Category send the `version` the client last saw. If someone else changed it in the meantime, the server returns `409 Conflict` with the current state, and the client shows it and asks the user to confirm again. Consume requests are an exception: two people each taking one can from the same case should both succeed, so `consume` checks only that enough remains.
3. **Idempotency keys.** Every mutating request carries a client-generated UUID (`Idempotency-Key` header), stored with the transaction. If the Wi-Fi drops after the server saved a change but before the phone got the reply, the app retries with the same key and the server returns the original result instead of consuming twice.

### 6.4 Background jobs

An in-process scheduler runs these jobs; last-run times are stored in the database so missed runs (e.g. after an outage) run once at startup.

| Job | Schedule | Purpose |
| --- | --- | --- |
| Alert evaluation | every 15 min and after relevant writes (debounced) | recompute low-stock/expiry/run-out alerts, publish new ones (§9) |
| Backup | hourly | SQLite backup to local disk, then copy to NAS (§12) |
| Power-failure kit | weekly (Sun 03:00) and when the UPS goes on battery | regenerate PDF, save to NAS (RP-4) |
| Digest | weekly (configurable) | build digest, show in app, email if possible (NT-3) |
| Full export | nightly | CSV + JSON export to NAS (NF-7) |
| Housekeeping | daily | expire sessions, prune old local backups, `PRAGMA optimize` |

### 6.5 Live updates

`GET /api/v1/events` is a Server-Sent Events stream. The server publishes small events (`item.changed`, `alert.new`, `ups.status`, `print-job.created`). Clients use them to refresh the dashboard and open screens and to raise notifications. SSE is chosen over WebSockets because the traffic is one-way, it reconnects automatically, and it passes through Caddy without extra setup.

**Release 1 uses polling instead.** The SSE stream mainly drives notifications (NT-2), which are (S), so it is built in R2. In R1 both clients refresh the dashboard and alerts when a screen opens and every 60 seconds, which meets NT-1. The "On battery" banner (§12.3) also comes from this poll. No server-side state depends on SSE, so adding it in R2 needs no data or API changes beyond the new endpoint.

### 6.6 Search (SR-1 – SR-3)

- An SQLite **FTS5** index covers Product name, brand, description and Category names. Exact matches on UPC and Item ID are checked first.
- Results are grouped by Product and show total quantity and the Places holding it, e.g. *"AA batteries — 62 each · Garage › Rack 2 › Bin 'Batteries' (48), Kitchen drawer (14)"* (scenario 4).
- Filters (SR-3) are query parameters: effective expiration range, Place subtree, opened, below par.

### 6.7 Online UPC lookup (PC-3, optional)

A provider interface with one implementation to start (Open Food Facts, which needs no account; others can be added). Calls have a 3-second timeout and only the UPC is sent. A result is only ever a suggestion the user confirms. With no internet the lookup is skipped without an error message beyond "no online details available".

## 7. Web Client (AR-4)

- Angular with Angular Material, desktop-first, responsive enough for a tablet or an iPhone browser (not a goal).
- **Main screens:** Dashboard · Search · Browse by Category · Browse by Location · Item detail with history · Intake · Shopping list · Reports · Reconciliation · Stocktake review · Administration (users, Categories, Places, Products, par levels, warning windows, label templates, import/export, system status).
- **USB barcode scanners:** a hand-held USB scanner acts as a keyboard. The search box and intake form recognize a fast burst of keystrokes ending in Enter as a scan and route it through `parseScan`. This is optional hardware, not a requirement.
- **Browser notifications (NT-2):** while a tab is open, new alerts from the SSE stream raise a browser notification (permission is requested once). This needs HTTPS, which §11 provides.
- Built as static files and served by Caddy from the server, so no installation is needed on Windows PCs.

## 8. Android App (AR-5, AR-6)

### 8.1 Screens and flows

The home screen is a large **Scan** button plus the dashboard summary. Everything else starts from a scan where possible.

- **Scan an Item label → Item screen** with large buttons: *Consume all*, *Consume some*, *Move*, *Discard*, *More* (adjust, open, split, reprint, history). Consume all is **1 tap + 1 confirm** after the scan; consume some is a number pad with the unit pre-set (NF-1: ≤ 3 taps, < 10 s).
- **Scan a UPC → Intake:** Product details filled in (PC-2) or a quick "new Product" form (PC-3). Then count, *individual labels* or *one bulk label* (IN-3), expiration (month/year picker by default, IN-4), destination (scan shelf/bin label or pick from recent places). Save prints labels.
- **Costco-haul mode (scenario 1):** keeps the chosen destination and printer between products, so ~30 products is a steady loop of *scan UPC → count → date → save*. Labels can be queued and printed at the end (LB-5).
- **Scan-to-move (MV-2):** scan Item or Container label → *Move* → scan destination label.
- **Consume without label (CN-5):** search or scan the UPC, pick a Place; the app pre-selects the Item that expires first.
- **Stocktake (ST-1):** choose a Location, scan every label; the server compares and the app shows missing / unexpected / wrong place lists, each with resolve actions (mark lost, move here, ignore).

### 8.2 Connection handling (AR-6)

- A connection indicator is always visible. `@capacitor/network` plus a lightweight server heartbeat detect loss.
- An action shows "Saving…" until the server confirms it. Only then does it show success (with a short vibration). On failure it shows **"Not saved"** with *Retry* (same idempotency key) or *Cancel*. The app never stores actions to send later.
- When disconnected, action buttons are disabled with a clear message.

### 8.3 Device features

- **Barcode scanning:** `@capacitor-mlkit/barcode-scanning` with the bundled ML Kit model, so scanning works without Google Play services downloads or internet. Supports UPC-A, EAN-13, EAN-8 and QR.
- **Label printing:** custom Capacitor plugin `label-printer` wrapping the chosen printer's Android SDK (§10).
- **Notifications (NT-2):** while the app is open, SSE events raise local notifications. In the background, `@capacitor/background-runner` checks `GET /alerts?since=` about every 15 minutes (Android's minimum) and raises local notifications through `@capacitor/local-notifications`. If the phone is not on the home network the check simply fails and tries again later. No cloud push service is used.
- **Power-failure kit on the phone:** when the app starts and a newer kit PDF exists, it downloads it to app storage, so a copy is on the phone even if Wi-Fi is down during an outage (RP-4, G4). This is a file to read, not offline operation.

### 8.4 Distribution

The APK is built from the monorepo and sideloaded. The server hosts the current APK at `https://inventory.home.arpa/app`. On login the app compares its version with the server's minimum supported version and offers the update (NF-8).

## 9. Alerts and Notifications (G2, G3)

### 9.1 Low stock (LS-1 – LS-4)

- **Par levels** can be set on a Category (in its reporting unit) or a Product (in packages or a compatible unit). A Product par and an ancestor Category par are evaluated independently.
- **Below par (LS-2):** on-hand total (roll-up for Categories) below the par quantity.
- **Run-out prediction (LS-3):** daily usage rate = consumed quantity over the last 90 days (configurable), weighted toward recent weeks, counting only `consume` transactions (not discards or moves). *Days left* = on hand ÷ daily rate. An alert is raised when days left is less than the lead time (default 14 days). Products with less than 3 weeks of history show "not enough history yet" instead of a prediction.
- **Shopping list (LS-4):** every below-par or predicted-run-out Product, or a Category's most-bought Product when the alert is on a Category, grouped by `usual_store`. Suggested amount brings stock back to par plus the lead time's expected usage. Printable and viewable on the phone.

### 9.2 Expiration (EX-1 – EX-4)

- **Warning window (EX-2):** global default (30 days), overridden by the nearest ancestor Category that sets one.
- **Expiring list (EX-1):** active Items whose effective expiration is past or within their window.
- **Use first (EX-3):** ranks expiring Items by *quantity at risk*. With a usage rate: at risk = remaining − (daily rate × days until expiry), floored at 0. Without one: remaining ÷ max(days until expiry, 1). So 10 cans expiring next month outrank 1 can expiring at the same time.
- **Spoilage report (EX-4, later):** sums `discard` transactions by reason, Category and Product over a period. The data is captured from release 1 (CN-2), so the report can be added later without migration.

### 9.3 Delivery

- The **alerts** table records each active alert (`type`, `target`, `first_raised_at`, `cleared_at`). The evaluation job compares the new set with the stored one; only newly raised alerts generate notifications, so users are not told the same thing every 15 minutes.
- **Dashboard (NT-1):** current alerts, always shown in both clients.
- **Digest (NT-3):** weekly summary of use-first and shopping-list items, saved as a viewable page in both clients and emailed through a configured SMTP account with `nodemailer` when the internet is up. Send failures are logged and retried at the next run; nothing else depends on them.

## 10. Labels and Printing (AR-7, LB-1 – LB-5)

### 10.1 Printer selection criteria

The printer is not chosen yet. The design assumes a portable thermal label printer that meets these criteria (in order):

1. A documented Android SDK (e.g. Brother Print SDK, Zebra Link-OS) **or** a standard protocol (IPP, raw TCP/9100, ESC/POS) usable from the server.
2. Prints a **bitmap** of arbitrary content at ≥ 203 dpi, so our own renderer controls the layout.
3. Bluetooth and/or Wi-Fi; battery powered.
4. Label sizes around 2 × 1 in (51 × 25 mm), with durable, freezer-safe label stock available.

### 10.2 Rendering

- Labels are rendered **once, on the server**, to a monochrome PNG at the printer's resolution, using `@napi-rs/canvas` for text and `bwip-js` for the QR code. Both clients print the same image, so labels look identical whichever path prints them.
- A **label template** (AD-3) is stored as JSON: label size, dpi, and positioned fields (QR code, Product name, date added, expiration, Item ID text, optional Place). Different printers or label sizes need only a new template (AR-7).
- Content (LB-1): QR code with the Item ID; Product name (shortened to fit); "Added 2026-12-08"; "Exp Nov 2027" if known; Item ID as text, e.g. `I-03X0-4`. Container and Location labels (LB-4) use the same system with their own templates.

### 10.3 Print paths and queue

- **Android path (primary):** the app fetches pending print jobs, downloads the PNGs and sends them to the printer through the `label-printer` plugin.
- **Server path (optional):** if the chosen printer is networked and supports IPP or raw printing, the server can print directly, e.g. for batch reprints from the web client.
- **Print queue (LB-5):** every label request creates a `print_job` (`pending` → `printed` / `failed` / `cancelled`). Intake can defer printing; the queue can be printed later in one batch from any phone. Reprints (LB-3) create a new job for an existing ID.

## 11. Security (AR-9, NF-9, U2)

- **Network:** service only reachable inside the home network (firewall + no router port forwarding).
- **TLS:** Caddy's internal CA (`tls internal`) issues the certificate for `inventory.home.arpa` and the fixed IP. The root certificate is installed once on each Windows PC (Windows certificate store, used by Edge and Chrome) and each Android phone (user certificate). The Android app's network security config trusts user-installed CAs for this host only. HTTPS also gives the browser a secure context, which notifications need.
- **Passwords:** hashed with Argon2id. Minimum length 8, no complexity rules (household users). Failed-login rate limiting per username.
- **Sessions:** random opaque tokens, stored hashed. The web client uses an `HttpOnly`, `Secure`, `SameSite=Strict` cookie (30-day sliding expiry). The Android app uses a bearer token kept in secure storage (90-day sliding expiry) so users stay signed in at the shelf.
- **Single role (U2):** all signed-in users can do everything. Disabled users cannot sign in, and their sessions end immediately. There is always at least one active user; the install script creates the first one.
- **Recovery:** if every password is forgotten, `inventory-admin reset-password <user>` on the server console resets one.

## 12. Backup, Restore and Availability

### 12.1 Backups (AR-3, NF-6)

- **Hourly:** the SQLite online backup API copies the live database to `/var/lib/inventory/backups/` without stopping the service. The copy is checked with `PRAGMA integrity_check`, compressed, and copied to the NAS share.
- **Retention:** on the NAS, hourly copies for 48 hours, daily for 60 days, weekly for 1 year (exceeds BK-3). Locally, the last 48 hourly copies.
- The database holds **everything**, including settings, label templates and print jobs, so one backup file is a complete restore point. Only the TLS root key and NUT config live outside it; they are backed up once at install and after changes by `inventory-admin backup-config`.
- **Monitoring:** `system/status` shows the last successful NAS backup. If it is older than 26 hours, the dashboard shows a warning to every user.
- If the NAS is unreachable, local backups continue and the copy is retried every hour.

### 12.2 Restore (BK-2)

`inventory-admin restore [file|--latest]` stops the service, keeps the current database aside, restores the chosen backup, runs migrations if it is from an older version, and restarts. The step-by-step procedure lives in `docs/restore.md`. A **restore test** (restore the latest NAS backup to a scratch directory and run integrity and row-count checks) runs automatically each week, and its result is shown on the system status page, so the procedure is known to work.

### 12.3 Power and UPS (AR-1, NF-4)

- NUT's `usbhid-ups` driver reads the UPS over USB. `upsmon` shuts the server down cleanly when the UPS reports low battery (NF-4, Should). systemd stops the service gracefully, which completes in-flight requests and checkpoints the WAL.
- The server also reads UPS status from NUT. When the UPS goes **on battery** it immediately regenerates the power-failure kit, saves it to the NAS (also on the UPS), and shows an "On battery – N% remaining" banner in both clients.
- With `synchronous=FULL`, a committed transaction is on disk even if power is lost abruptly.
- BIOS "power on after AC loss" plus systemd ensure the service returns after power is restored, with no internet needed.

## 13. Reports and Power-Failure Support (§6.13)

All reports are produced on the server with **pdfmake** (no headless browser needed) and are also available as CSV (RP-6).

| Report | Content |
| --- | --- |
| Inventory by Location (RP-1) | Place tree, each Item with Product, quantity, effective expiration, Item ID |
| Inventory by Category (RP-1) | Category tree with roll-up totals and Places |
| Use soon (RP-2) | Expiring and "use first" list |
| Shopping list (LS-4) | Grouped by store |
| **Power-failure kit (RP-3)** | Grouped by Location so it can be used at the shelf. Columns: Item ID (with check character), Product, quantity on hand, expiration, and blank columns **"Used / removed"** and **"Initials"**. Header shows the generation time. Empty lines at the end of each Location for unlisted Items. |

**Reconciliation (RP-5):** a quick-entry screen in the web client, designed for typing from paper. Each row is *Item ID → action (consume / discard / adjust) → amount → date*. The check character catches typos as each ID is entered, and the row shows the Product name to confirm. The batch is submitted as one request; each row becomes a transaction with the handwritten date as `occurred_at` and a shared `batch_id`, so the whole batch can be reviewed or undone.

**Exports (NF-7):** `GET /admin/export` returns a ZIP of CSV files (one per table) plus a JSON file, with a README describing the columns. The same export is written to the NAS nightly.

## 14. Administration and Initial Setup (AD-1 – AD-4)

- Users, Categories, Places, Products, par levels, warning windows, units and label templates are all managed from the web client.
- **Retire, don't delete:** Categories, Places and Products that are in use are retired rather than deleted, so history keeps resolving to names (AD-2). Moving a Category or Place subtree rewrites the `path` values below it in one transaction.
- **Product merge (PC-5):** moves all Items, codes and par levels to the surviving Product, records the merge, and marks the other Product `merged_into_id`. Old transactions remain readable.
- **CSV import (AD-4):** upload, preview with per-row validation errors, then commit in one transaction. Templates are downloadable from the import screen.

## 15. Upgrades and Maintenance (NF-8)

- Releases are versioned with semantic versioning; server, web and mobile share one version number.
- A release is a single archive containing the built server, the web client files and the APK. `inventory-admin upgrade <archive>`:
  1. takes a backup,
  2. unpacks the new version alongside the old,
  3. runs database migrations,
  4. switches the `current` symlink and restarts,
  5. checks `/system/status`, and rolls back to the previous version and backup automatically if it fails.
- The API is versioned (`/api/v1`). The server reports a minimum supported app version so old phones are prompted to update instead of failing in confusing ways.
- A short household runbook (`docs/runbook.md`) covers: upgrade, restore, adding a user, replacing the label printer, and what to do in a power outage.

## 16. Testing Strategy

- **Shared package:** unit tests (Vitest) for unit conversion, partial dates, ID encoding and check character, roll-up folding, urgency ranking and run-out prediction.
- **Server:** integration tests against a real temporary SQLite database for every endpoint, including concurrency tests (parallel consumes on one Bulk Item, conflicting edits, retried idempotent requests) for NF-5.
- **Web:** component tests and Playwright end-to-end tests for the main flows (intake, consume, move, reconcile, reports).
- **Android:** component tests in `client-core`/`mobile`; manual test script on a real phone for scanning and printing.
- **Performance:** a seed script generates NF-2 scale data (10,000 Items, 2,000 Products, 2 years of transactions); searches, scans and dashboard must respond in < 1 s with 5 simulated clients (NF-3).
- **Operations:** the automatic weekly restore test (§12.2) and a pulled-plug test of the UPS shutdown before go-live.

## 17. Release Plan

| Release | Contents |
| --- | --- |
| **R1 – first usable release** | All **(M)** requirements: catalog, intake with Item labels (Container and Location labels are R2), consume/discard/adjust, bulk Items, moves (destination picked from a list), Places and Containers, Categories and roll-ups, par levels and below-par alerts, expiration alerts, dashboard (refreshed by polling, §6.5), search/browse, reports and power-failure kit, history, admin, backups, UPS monitoring, exports. Also three **(S)** items: partial-date entry (IN-4), shelf-life defaults (IN-5) and clean UPS shutdown (NF-4) |
| **R2** | Remaining **(S)** requirements: online UPC lookup, product merge, open/use-within, Container/Location labels and scan-to-move, batch/deferred printing, split, mixed-date lots, run-out prediction, shopping list, use-first ranking, SSE live updates and notifications, digest, filters, scheduled kit, reconciliation screen, undo, stocktake, CSV import |
| **Later** | **(C)** requirements: nested Containers in the UI, tags, spoilage report |

Partial dates and shelf-life***** defaults were moved into R1 because they are cheap once the R1 data model is in place. Clean UPS shutdown was moved into R1 because it is NUT configuration only, with no application code. Container/Location labels stay in R2, to be reconsidered for R1 once the label printer has been chosen and tested. The R1 implementation plan ([r1_implementation_plan.md](r1_implementation_plan.md) §1.3) records these decisions. Because the data model already allows for nested Containers (LC-3), tags (CT-5) and spoilage data (EX-4), the later items need no data migration. Tags would add a `tags` table and a `product_tags` join table.

**Suggested build order for R1:** host setup and deployment scripts → shared package and data model → catalog, Places, Categories → intake, consume, move with history → web client browse/search → Android scan flows → labels and printing → alerts and dashboard → reports and power-failure kit → backups, UPS and status page.

## 18. Requirements Traceability

| Requirement | Design section |
| --- | --- |
| G1 | §5, §6.6, §7, §8 |
| G2 | §9.1 |
| G3 | §5.6, §9.2 |
| G4, AR-2 | §2, §3.2, §6.7, §8.3, §12.3, §13 |
| AR-1 | §3 |
| AR-3, NF-6 (BK-1–BK-3) | §4.3, §12.1, §12.2 |
| AR-4 | §7 |
| AR-5 | §8 |
| AR-6 | §6.3, §8.2 |
| AR-7, LB-1–LB-5 | §5.7, §10 |
| AR-8, RP-1–RP-6 | §13 |
| AR-9, NF-9, U1, U2 | §3.2, §11 |
| AR-10 | §4 |
| PC-1–PC-5 | §5.2, §6.7, §8.1, §14 |
| IN-1–IN-5 | §5.3, §5.6, §8.1 |
| LC-1–LC-4 | §5.2 (places) |
| CT-1–CT-5 | §5.2, §5.4, §17 |
| CN-1–CN-5 | §5.3, §5.6, §6.2, §8.1 |
| BK-I-1–BK-I-4 | §5.2 (product_codes, item_lots), §5.3, §6.2 |
| MV-1, MV-2 | §5.2, §8.1 |
| LS-1–LS-4 | §9.1 |
| EX-1–EX-4 | §9.2 |
| NT-1–NT-3 | §6.5, §7, §8.3, §9.3 |
| SR-1–SR-3 | §6.6 |
| HS-1, HS-2 | §5.5 |
| ST-1 | §8.1 |
| AD-1–AD-4 | §11, §14 |
| NF-1 | §8.1 |
| NF-2, NF-3 | §3.1, §5.4, §6.6, §16 |
| NF-4 | §3, §12.3 |
| NF-5 | §6.3 |
| NF-7 | §13 |
| NF-8 | §8.4, §15 |

## 19. Open Questions and Risks

| # | Item | Impact | Proposed next step |
| --- | --- | --- | --- |
| 1 | **Label printer not chosen.** SDK quality varies a lot between vendors. | The Android printing plugin depends on it. | Short-list 2–3 models against §10.1; build a one-day prototype printing a server-rendered PNG before buying in quantity. |
| 2 | **Router local DNS.** Not every home router supports custom host names. | Users may need to use the IP address. | Check the router; otherwise run a small DNS service on the mini-PC or use the IP. |
| 3 | **NAS protocol and permissions** (SMB or NFS, dedicated account). | Backup job configuration. | Confirm the NAS model and create a dedicated share and account. |
| 4 | **Is the Wi-Fi access point on the UPS?** | During an outage, phones may lose access even though the server is up. | If not, consider adding it; the power-failure kit covers the gap either way. |
| 5 | **Installing the local root certificate** on each device is a one-time step that less technical users may find confusing. | Setup friction. | Provide an illustrated page served over plain HTTP at `/setup` with the certificate download and instructions. |
| 6 | **Email provider for digests** (NT-3). | Optional feature. | Choose an SMTP account (e.g. an app password on an existing mail account). |
| 7 | **Background notification limits on Android.** Battery optimizations can delay the 15-minute background check. | Late notifications (NT-2 is Should). | Document excluding the app from battery optimization; the dashboard is always correct regardless. |
