# Requirements for a new Household Inventory Management Tool

**Status:** Draft v0.5, ready for the design phase (2026-12-07)

Priorities: **(M)** Must have for the first usable release · **(S)** Should have · **(C)** Could have / later.

---

## 1. Concept and Goals

This document describes the requirements for a new software tool for household inventory management. Inventory can refer to almost any item used in a household: packaged food, office supplies, paper goods, tools, etc.

Our family has memberships at both Costco and Sam's Club to buy supplies in bulk. We also keep an eye out for other opportunities to buy in bulk to save money. We have a large family, so we can go through a lot of supplies in a short amount of time.

The tool exists to achieve these goals:

- **G1 – Know what we have and where it is.** Any family member can find out how much of something we have and where it is stored.
- **G2 – Don't run out.** We are told in time to restock before we run short of a supply.
- **G3 – Don't lose bulk savings to spoilage.** We get advance notice to focus on consuming items before they expire.
- **G4 – Work independently of the internet.** All core functions keep working with no internet connection, and essential information is still available during a power failure.

## 2. Scope

**In scope:** a home-network service, a browser-based web client (used from Windows PCs) and an Android app, barcode scanning, label printing, location and category tracking, consumption tracking, low-stock and expiration alerts, printed reports.

**Out of scope:**

- Cloud hosting, or remote access from outside the home network
- A native iOS app (the web client may still work in an iPhone browser on the home network, but this is not a goal)
- Online ordering
- Recipe and meal planning
- Tracking more than one household
- Price and savings tracking
- User roles or differing permission levels
- Offline operation of the Android app
- Per-person consumption reporting

## 3. Users

- **U1 – Household members.** Several family members of varying technical skill use the tool, often at the same time. Everyday actions (add, consume, move) must be simple enough for any member.
- **U2 – Single shared role.** There is one permission level: every user can do everything, including administration (users, categories, locations, thresholds, backups, settings). Each person has their own login. The logins exist so that history shows who made each change, not to restrict access.

## 4. Glossary

| Term | Meaning |
| --- | --- |
| **Product** | A *kind* of thing we buy, e.g. "Brand X Spaghetti Sauce, 24 oz". It has a UPC (optional), name, description, category, and standard package size. |
| **Item** | One tracked *physical* unit in our inventory, an instance of a Product. It has its own location, remaining quantity, and optionally a label and an expiration date. |
| **Bulk Item** | An Item that represents a multi-unit purchase (e.g. a case of 12 cans) and carries a single label. |
| **Label** | A printed sticker with a unique, machine-readable Item ID that identifies one Item. |
| **Category** | A node in the product hierarchy (e.g. Canned Vegetables ⇒ Canned Tomatoes ⇒ Spaghetti Sauce). |
| **Location** | A node in the storage hierarchy: Area (garage) ⇒ Unit (shelf rack) ⇒ Position (shelf 2). |
| **Container** | A movable storage object (e.g. a bin) that holds Items and is itself placed in a Location. It can carry its own label. |
| **Quantity / Unit** | An amount with a unit of measure: count, weight (oz, lb, g, kg), or volume (fl oz, ml, l, gal). |
| **Par level** | The minimum quantity of a Category or Product we want on hand before restocking. |
| **Transaction** | A recorded event that changes inventory: add, consume, move, adjust, discard, split. |

## 5. Architecture and Platform Constraints

- **AR-1 (M)** The core tool runs as a networked service on a dedicated Linux server on the home network:
  - **Hardware:** a mini-PC bought specifically for this tool and used for nothing else. Its specifications (CPU, memory, SSD capacity) are not fixed yet: the design phase will set them from the chosen architecture and the scale targets in NF-2.
  - **Storage:** the live database is kept on the mini-PC's integrated SSD (see AR-3).
  - **Network:** wired to the home network by Ethernet, not Wi-Fi.
  - **Power:** supported by the existing household UPS, connected to the mini-PC by USB so the server can read the UPS status (on battery, battery level, low battery) during a power failure (see NF-4).
- **AR-2 (M)** No cloud dependency: every core function works with the internet disconnected. Internet access may *optionally* enhance the tool (e.g. looking up an unknown UPC) but must never be required.
- **AR-3 (M)** The live database runs on the server's integrated SSD, not on a network file share (running a live database over a network share risks corruption). Network Attached Storage (NAS) provides redundancy: frequent automated backups are written to the NAS, meeting BK-1–BK-3.
- **AR-4 (M)** A browser-based web client, served from the Linux machine, lets Windows PCs (and any other device with a modern browser) on the home network manage the inventory: all functions, including administration and reports. No installed Windows application is required.
- **AR-5 (M)** An Android application handles actions best done at the point of storage:
  - Entering new items as they are purchased
  - Removing items as they are consumed
  - Other edits, such as moving items from place to place
  - Scanning UPCs and inventory labels with the phone camera
- **AR-6 (M)** Wi-Fi is reliable at every storage location, so the Android app may assume it is connected to the service. If the connection drops, the app must say so clearly and must not appear to accept actions it has not saved. Offline queueing and sync are out of scope.
- **AR-7 (M)** The system prints sticker labels on a portable label printer. No printer has been chosen yet. The printer will be chosen for a documented SDK or standard printing protocol supported from Android and/or the server. The design keeps label layout and size configurable rather than tied to one model.
- **AR-8 (M)** The system produces hard-copy output that supports inventory management during a power failure (see §6.13).
- **AR-9 (M)** Access is restricted to the home network and requires an individual user login. The service must not be exposed to the internet.
- **AR-10 (M)** Technology stack:
  - **Server:** the server-side code runs on Node.js and is written in TypeScript.
  - **Web client:** the browser-based client (AR-4) is built with Angular.
  - **Android app:** the Android app (AR-5) is built with Ionic and Capacitor, using Angular and TypeScript. Native Capacitor plugins provide device features such as camera barcode scanning and, if needed, the label printer's SDK (AR-7).
  - *Design note:* the web client and the Android app should share code where practical (e.g. data models, API services, validation, unit conversion), and the TypeScript types for the data exchanged with the server should be shared with the server code, so all three parts stay consistent.

## 6. Functional Requirements

### 6.1 Product Catalog

- **PC-1 (M)** Maintain a local catalog of Products: name, description, brand, UPC (optional), category, package size and unit, optional default shelf life, and optional usual store (e.g. Costco, Sam's Club) for grouping shopping lists.
- **PC-2 (M)** Scanning a UPC already in the catalog fills in the Product details automatically.
- **PC-3 (M)** When a scanned UPC is unknown, the user can create the Product by hand. *(S)* If the internet is available, the tool may offer details from an online UPC database for the user to confirm.
- **PC-4 (M)** Products without a UPC (bulk produce, homemade or repackaged goods, tools) can be created by hand.
- **PC-5 (S)** Users can merge duplicate Products and edit Product details, with the changes reflected on all related Items.

### 6.2 Adding Items (Intake)

- **IN-1 (M)** Products can be scanned in via UPC or entered by hand. By default each new Item receives an inventory label so it can be tracked as it is stored and consumed. Labeling is optional: low-value or non-expiring items (e.g. tools, office supplies) can be tracked by count alone, without a label.
- **IN-2 (M)** Each Item records: Product, quantity and unit, expiration date (optional; tools and paper goods often have none), location or container, date added, and the user who added it.
- **IN-3 (M)** Fast entry of several identical Items: scan once, enter a count, and print the matching number of labels (or a single Bulk Item label; see §6.7).
- **IN-4 (S)** Expiration dates can be entered quickly, accepting partial dates (month/year) as found on many packages.
- **IN-5 (S)** A default expiration is suggested from the Product's shelf life when no date is printed on the package.

### 6.3 Labels

- **LB-1 (M)** Each label carries a unique Item ID in a machine-readable code (barcode or QR code) and human-readable text: at least the Product name, the date added, and the expiration date if known.
- **LB-2 (M)** Scanning an Item label from any client opens that Item, ready for actions such as consume, move or adjust.
- **LB-3 (M)** Labels can be reprinted (damaged or lost labels). Retired Item IDs are never reused.
- **LB-4 (S)** Containers and storage Locations (shelves) can be labeled, so a user can scan "this Item" then "this shelf or bin" to record a move.
- **LB-5 (S)** Labels can be printed in batches, and printing can be deferred when the printer is not at hand.

### 6.4 Locations and Containers

- **LC-1 (M)** Items are tracked by storage area (e.g. closet, garage, den), and further down to a specific unit or shelf. Users define the hierarchy and its depth is flexible.
- **LC-2 (M)** A Location can hold Containers (e.g. a storage bin), which hold tracked Items. Moving a Container moves everything in it.
- **LC-3 (C)** Containers can be nested (a box inside a bin). Not required for the first release, but the data model should not prevent it.
- **LC-4 (M)** Users can view everything in a Location or Container, including sub-locations.

### 6.5 Categories and Roll-up

- **CT-1 (M)** Products are organized in a hierarchy of Categories of any depth (e.g. Canned Vegetables ⇒ Canned Tomatoes ⇒ Spaghetti Sauce).
- **CT-2 (M)** Each Category rolls up the key information for everything beneath it: total quantity on hand, number of Items, nearest expiration date, and locations. Example: the total amount of spaghetti sauce across multiple cans of different sizes and brands.
- **CT-3 (M)** Roll-ups convert between compatible units (e.g. 15 oz + 24 oz cans → total oz; ml + fl oz). Each Category has a reporting unit. The design must define how a Category containing incompatible units (e.g. count vs. weight) is reported.
- **CT-4 (S)** A Product belongs to exactly one Category.
- **CT-5 (C)** Tags for groupings that cut across categories (e.g. "emergency supplies", "camping"), usable as filters in search and reports. Not required for the first release, but the design should leave room for them.

### 6.6 Consumption and Removal

- **CN-1 (M)** Scanning an Item's label lets a user record consumption of the whole Item (removed from stock) or part of it (by count, weight or volume).
- **CN-2 (M)** Users can discard an Item with a reason (expired, spoiled, damaged, lost, given away), recorded separately from normal consumption so spoilage can be measured.
- **CN-3 (M)** Users can adjust the quantity of an Item to correct errors.
- **CN-4 (S)** Users can mark an Item as opened, optionally setting a shorter "use within" date (e.g. refrigerate after opening, use within 7 days).
- **CN-5 (M)** Consuming an Item with no label, or without its label at hand: users can select it by Product and location. By default the system suggests the Item that expires first. This is a Must because unlabeled Items are allowed (see IN-1).

### 6.7 Bulk Items

- **BK-I-1 (M)** A single tracked Item can represent a bulk buy (e.g. a case of spaghetti sauce). The Bulk Item gets a single label, which is used to track consumption by unit count, weight or volume.
- **BK-I-2 (M)** Roll-ups count a Bulk Item's remaining contents correctly (e.g. 12-can case with 5 remaining = 5 cans × 24 oz).
- **BK-I-3 (S)** A Bulk Item can be split: some or all units are separated into individual Items (with their own labels) or moved to another location, e.g. moving 4 cans from the garage case to the kitchen pantry.
- **BK-I-4 (S)** A Bulk Item can carry a single expiration date or, if needed, multiple dates for mixed-date contents.

### 6.8 Moving

- **MV-1 (M)** Users can move an Item or Container to a different Location or Container, recorded as a transaction.
- **MV-2 (S)** Scan-to-move: scan the Item or Container label, then scan the destination label.

### 6.9 Low-Stock Monitoring (G2)

- **LS-1 (M)** A par level can be set on a Category or a Product.
- **LS-2 (M)** The system flags any Category or Product whose on-hand quantity is below its par level.
- **LS-3 (S)** The system estimates consumption rates from transaction history and predicts the date stock will run out. A warning is given when that date falls inside a configurable lead time (e.g. "about 10 days of paper towels left").
- **LS-4 (S)** Generate a shopping list from low-stock items, which can be grouped by usual store (Costco, Sam's Club, other).

### 6.10 Expiration Monitoring (G3)

- **EX-1 (M)** The system lists Items that are expired or will expire within a warning window.
- **EX-2 (M)** The warning window is configurable globally, with overrides per Category (e.g. 7 days for dairy, 90 days for canned goods).
- **EX-3 (S)** A "use first" view ranks Items by urgency, considering both expiration date and quantity remaining (e.g. 10 cans expiring next month outrank 1 can).
- **EX-4 (C)** Spoilage reporting: quantity discarded over time, by Category and Product, to show which bulk purchases tend to spoil. No monetary values are tracked.

### 6.11 Alerts and Notifications

- **NT-1 (M)** A dashboard on all clients shows current low-stock and expiring items.
- **NT-2 (S)** The Android app and the web client (via browser notifications) show notifications for new low-stock and expiration alerts while on the home network, without relying on cloud push services.
- **NT-3 (S)** A periodic digest (e.g. weekly) summarizes what to use soon and what to buy. It is shown in the app and also sent by email when the internet is available. Email is optional: if it can't be sent, the digest stays available in the app and nothing else is affected.

### 6.12 Search and Browse

- **SR-1 (M)** Search by Product name, brand, UPC, Category or Item ID, showing the matching quantities and locations.
- **SR-2 (M)** Browse by Category hierarchy and by Location hierarchy, each with roll-ups.
- **SR-3 (S)** Filter by expiration range, location, opened status and low stock.

### 6.13 Reports and Hard Copy (incl. Power-Failure Support)

- **RP-1 (M)** Printable inventory report by Location (what is where) and by Category (how much of each).
- **RP-2 (M)** Printable expiration report ("use soon" list).
- **RP-3 (M)** Power-failure kit: a printable inventory with a blank column for recording consumption or removal by hand, listing Item IDs so the entries can be keyed back in afterwards.
- **RP-4 (S)** The system regenerates the power-failure kit automatically on a schedule (e.g. weekly PDF saved to the NAS and/or a client device) so a recent copy exists before an outage. A printer may not be available during one.
- **RP-5 (S)** Reconciliation: after an outage, enter the handwritten changes in bulk in a quick-entry screen.
- **RP-6 (S)** Export any report or the full dataset to CSV/PDF.

### 6.14 History and Audit

- **HS-1 (M)** Every transaction is recorded with timestamp, user, Item, action, and before/after values. The user is recorded so mistakes can be traced and fixed. There is no per-person consumption reporting.
- **HS-2 (S)** Users can view an Item's history and undo a recent mistaken transaction.

### 6.15 Stocktake

- **ST-1 (S)** Stocktake mode: pick a Location, scan every label present, and the system reports Items that are missing, unexpected, or in the wrong place, letting the user resolve each one.

### 6.16 Administration

- **AD-1 (M)** Manage user accounts (create, disable, reset password). All accounts have the same permissions.
- **AD-2 (M)** Manage the Category and Location hierarchies (create, rename, move, retire), without losing history.
- **AD-3 (M)** Configure par levels, warning windows, units, and label templates.
- **AD-4 (S)** Bulk import of Products, Items and Locations from CSV for initial setup.

## 7. Non-Functional Requirements

- **NF-1 Usability (M):** Recording consumption of a labeled Item on Android takes no more than 3 taps after the scan and under 10 seconds. Initial intake of a typical Costco trip (~30 products) is practical in one session.
- **NF-2 Scale (M):** at least 10,000 active Items, 2,000 Products, 15 users, and 5 concurrent clients, with no noticeable slowdown.
- **NF-3 Performance (S):** Searches and scans return in under 1 second on the home network.
- **NF-4 Availability (M):** The service starts automatically after a reboot or power restoration and needs no internet to start. The server and NAS are on an existing UPS; the server monitors it over its USB connection (AR-1). **(S)** The server shuts down cleanly when the UPS signals low battery over USB, so no data is lost.
- **NF-5 Data integrity (M):** Concurrent edits from multiple clients never corrupt data or silently lose a transaction.
- **NF-6 Backup and restore (M):** **BK-1** automated backups to the NAS at least daily; **BK-2** a documented, tested restore procedure; **BK-3** at least 30 days of backups retained.
- **NF-7 Data portability (M):** All data can be exported in an open format (CSV/JSON), so the family is never locked into the tool.
- **NF-8 Maintainability (S):** Clients and server are versioned. Upgrades preserve data and can be done by a household member without specialist help.
- **NF-9 Security (M):** Logins are required, passwords are stored securely, and traffic is encrypted on the home network where practical.

## 8. Key Usage Scenarios

1. **Costco haul:** Unload at the garage; scan each product's UPC on Android; enter the count or mark it as a case; enter the expiration; print labels on the portable printer; scan the shelf label to set the location.
2. **Grab from storage:** Take 2 cans from the garage case; scan the case label; consume 2. The kitchen pantry shows them only if they are moved rather than consumed (BK-I-3).
3. **Weekly check:** Open the dashboard; see "use first" and low-stock lists; generate a shopping list for Sam's Club.
4. **Where is it?** Search "batteries AA" in the web client on a Windows PC: total count and the bin and shelf where they are.
5. **Power outage:** Use the pre-printed power-failure kit; write down consumption against Item IDs; key it in afterwards via reconciliation.
6. **Cleanup:** Discard expired yogurt with reason "expired"; it shows in the spoilage report.
