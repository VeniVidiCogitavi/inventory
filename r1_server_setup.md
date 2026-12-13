# Server Host Setup (M0)

**Status:** Draft v0.1 (2026-12-10)
**Based on:** [r1_implementation_plan.md](r1_implementation_plan.md) M0, [inventory_design.md](inventory_design.md) §3, §4.3, §11, §12

This document explains how to take the chosen mini-PC from the box to the M0 exit state: Debian is installed and locked down, the base services are in place, and `https://inventory.home.arpa/api/v1/health` answers from a PC and a phone without certificate warnings. It covers everything the coming milestones expect to find on the host. Application code (schema, migrations, the real server) arrives in M1 and later.

Each numbered section below becomes one idempotent script under `deploy/host/` (e.g. `deploy/host/40-firewall.sh`) as M0 proceeds, so the host can be rebuilt from the repository. Until those scripts exist, this document is the procedure.

---

## 0. Before You Start

### 0.1 The hardware

| Item | Value | Notes |
| --- | --- | --- |
| Model | MeLE Quieter 4C (Business Grade), Intel N150 | Fanless, 4 cores / 4 threads |
| RAM | 16 GB LPDDR5 (soldered) | Twice the design's 8 GB; no change needed |
| Storage | 512 GB SSD in an M.2 2280 slot | The slot takes NVMe **or** SATA drives. Check which type yours is in step 2.4. It decides the disk name (`nvme0n1` or `sda`). |
| Network | Gigabit Ethernet; Wi-Fi 5 and Bluetooth 5.1 | The server uses **Ethernet only**. Wi-Fi is turned off (step 2.6). |
| BIOS | AMI-style setup, opened with **Del** at power-on | Has an **Auto Power ON** setting (D5) |

### 0.2 Values to fill in

Decide these first. The commands below use the example values; replace them with yours.

| Name | Example | Where it comes from |
| --- | --- | --- |
| `SERVER_IP` | `192.168.1.20` | DHCP reservation you create on the router (step 3.1) |
| `HOME_SUBNET` | `192.168.1.0/24` | The router's LAN settings |
| Admin login | `invadmin` | Your choice; this is a person's login with `sudo`, not the service account |
| Time zone | `America/Chicago` | Household location |
| `NODE_MAJOR` | the current **Active LTS** line | [nodejs.org release schedule](https://nodejs.org/en/about/previous-releases). Use Active LTS, not Current or Maintenance. |
| Router local DNS | yes / no | D4: check whether the router can add a host name |

### 0.3 What you need

- A USB stick (≥ 2 GB) for the installer. Writing the image erases it.
- A monitor (HDMI), USB keyboard and Ethernet cable for the first boot.
- A Windows PC with [Rufus](https://rufus.ie) for writing the installer, and the built-in OpenSSH client for remote access.
- The Debian 13 ("trixie") **amd64 netinst** ISO from [debian.org](https://www.debian.org/distrib/netinst). Check its SHA256 against `SHA256SUMS` on the same page.

> **Windows will be erased.** The box ships with Windows 11. Installing Debian over the whole disk removes it. If you might want it back, make a recovery drive first. MeLE's BIOS update tools may need Windows, so do step 1.1 before you wipe it.

## 1. Firmware (BIOS)

### 1.1 Update the BIOS (optional, do it while Windows still runs)

Check [MeLE's BIOS page](https://mele.cn/support/bios-en.html) for a newer BIOS for the Quieter 4C **N150** (not the N100 model, which has the same name). Install it only if one is listed for your exact model. If none is listed, skip this step.

### 1.2 Settings

Power on and press **Del** repeatedly until the setup screen appears. Menu names vary between BIOS versions; look under *Advanced*, *Chipset* or *Power*.

| Setting | Value | Why |
| --- | --- | --- |
| **Auto Power ON** / *State after G3* / *Restore on AC power loss* | **Power On** (S0) | NF-4: the server must start by itself when power comes back. **This closes D5.** |
| OS Selection (if present) | *Linux* / *Intel Linux* | Some MeLE models need this for Linux to install or sleep correctly |
| Secure Boot | Leave **enabled** | Debian boots with Secure Boot. Disable it only if the installer will not start. |
| Boot order | USB first for the install, internal SSD first afterwards | |
| Wake on LAN | Optional | Lets you power the box on remotely; harmless either way |
| Wi-Fi / Bluetooth (if the BIOS can disable them) | Disabled | Not used; less to secure |

Save and exit (usually F4 or F10).

## 2. Install Debian

### 2.1 Write the installer

In Rufus, select the USB stick and the netinst ISO, and choose **DD Image mode** when Rufus asks. This is the mode Debian recommends.

### 2.2 Run the installer

Connect Ethernet, boot from the USB stick (press **F7** or use the BIOS boot menu if the box doesn't boot from it automatically), and pick **Install** (the text installer is fine).

| Installer screen | Answer |
| --- | --- |
| Language, location, keyboard | Household's |
| Hostname | `inventory` |
| Domain name | `home.arpa` |
| Root password | **Leave blank.** The root account is then locked and the first user gets `sudo`. |
| User | Your admin login (e.g. `invadmin`), strong password |
| Time zone | Household's |
| Partitioning | *Guided – use entire disk* → the internal SSD (**not** the USB stick) → *All files in one partition*. This creates an EFI partition, an ext4 root and swap. No LVM or encryption: an encrypted disk could not boot by itself after a power cut (NF-4). |
| Mirror | A Debian mirror near you (`deb.debian.org` is fine) |
| Popularity contest | No |
| Software selection | **Untick** *Debian desktop environment* and *GNOME*. **Tick** *SSH server* and *standard system utilities*. Nothing else. |
| GRUB | Install to the internal SSD |

Remove the USB stick when the installer asks you to reboot.

### 2.3 First login and base packages

Log in on the console with the admin user, then:

```bash
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y curl gnupg ca-certificates sqlite3 smartmontools \
    unattended-upgrades apt-listchanges chrony nftables rfkill \
    build-essential python3        # build tools: fallback if better-sqlite3 or @napi-rs/canvas ever build from source
```

### 2.4 Record the hardware facts

```bash
ip -br link                                        # Ethernet interface name (e.g. enp1s0) and its MAC address
lsblk -d -o NAME,TRAN,MODEL,SIZE                   # nvme0n1 = NVMe; sda with TRAN=sata = SATA
sudo smartctl -a /dev/nvme0n1                      # or /dev/sda; confirm SMART works and the drive is healthy
lscpu | grep 'Model name'                          # expect Intel N150
free -h                                            # expect ~15 GiB
```

Write the interface name, MAC address and disk type into the deployment notes (`deploy/host/README.md`). The firewall and status page will need them.

### 2.5 Firmware check

```bash
sudo dmesg --level=err,warn | grep -i -E 'firmware|i915|iwlwifi|r8169'
```

The Debian 13 installer includes non-free firmware, so this should be quiet. If it reports missing firmware for the Ethernet or graphics chip, install the package it names (`firmware-realtek`, `firmware-intel-graphics`, `firmware-misc-nonfree`).

### 2.6 Turn off radios and sleep

```bash
sudo rfkill block wifi bluetooth          # rfkill keeps this setting across reboots
sudo systemctl mask sleep.target suspend.target hibernate.target hybrid-sleep.target
```

Leave the power button on its default (*poweroff*). A short press then shuts the server down cleanly, which is the safe instruction for the household runbook.

## 3. Network and Remote Access

### 3.1 Fixed IP (design §3.2)

On the router, create a **DHCP reservation** for the Ethernet MAC address from step 2.4 → `SERVER_IP`. Leave Debian on DHCP (the installer's default). Then reboot the server and check it:

```bash
ip -br addr          # the Ethernet interface shows SERVER_IP
```

### 3.2 Host name (D4)

- **If the router supports local DNS entries:** add `inventory.home.arpa` → `SERVER_IP`. Check from the Windows PC with `Resolve-DnsName inventory.home.arpa`.
- **If it doesn't:** use the IP address. The TLS certificate covers the IP as well (step 6). We do **not** recommend running DNS on the mini-PC for the whole house: if it were down, every device in the house would lose name lookups, not just the inventory. Record the outcome against D4 in the plan.

### 3.3 SSH with keys only

On the Windows PC (PowerShell):

```powershell
ssh-keygen -t ed25519                     # accept the default path; set a passphrase
type $env:USERPROFILE\.ssh\id_ed25519.pub | ssh invadmin@192.168.1.20 "mkdir -p ~/.ssh && chmod 700 ~/.ssh && cat >> ~/.ssh/authorized_keys && chmod 600 ~/.ssh/authorized_keys"
ssh invadmin@192.168.1.20                 # must log in without the account password
```

Only once key login works, on the server:

```bash
sudo tee /etc/ssh/sshd_config.d/10-inventory.conf >/dev/null <<'EOF'
PasswordAuthentication no
KbdInteractiveAuthentication no
PermitRootLogin no
EOF
sudo sshd -t && sudo systemctl reload ssh
```

Keep the monitor and keyboard handy until step 4 is done, in case you lock yourself out.

## 4. Firewall (AR-9)

Inbound traffic is allowed only to SSH, HTTP (redirect and `/setup`) and HTTPS, and only from the home subnet. Everything else is dropped. NUT (step 8) listens on localhost only, so it needs no rule.

```bash
sudo tee /etc/nftables.conf >/dev/null <<'EOF'
#!/usr/sbin/nft -f
flush ruleset

define HOME_V4 = 192.168.1.0/24

table inet filter {
    chain input {
        type filter hook input priority filter; policy drop;
        iif lo accept
        ct state established,related accept
        ct state invalid drop
        ip protocol icmp accept
        ip6 nexthdr ipv6-icmp accept            # required for IPv6 neighbour discovery
        ip saddr $HOME_V4 tcp dport { 22, 80, 443 } accept
    }
    chain forward {
        type filter hook forward priority filter; policy drop;
    }
    chain output {
        type filter hook output priority filter; policy accept;
    }
}
EOF
sudo nft -c -f /etc/nftables.conf                 # syntax check only
sudo systemctl enable --now nftables
sudo nft list ruleset
```

Do the first `enable --now` **at the console**, or from SSH with a second session already open, so a mistake in `HOME_V4` can't lock you out. Clients reach the server over IPv4 (the DNS entry or the IP address), so no IPv6 service rule is needed.

Also check on the router that **no port is forwarded** to `SERVER_IP` and that UPnP is off or doesn't list the server (AR-9). M9 tests this again from outside the subnet.

## 5. Time, Updates and Logs

### 5.1 Time (design §3.2)

Installing `chrony` in step 2.3 replaced `systemd-timesyncd`. Debian's default `chrony.conf` already uses the Debian pool and `rtcsync`, which keeps the hardware clock in step for running without internet. If the router offers NTP, add it so time syncs even when the internet is down:

```bash
echo 'server 192.168.1.1 iburst' | sudo tee /etc/chrony/sources.d/router.sources
sudo systemctl restart chrony
chronyc sources
timedatectl            # "RTC in local TZ: no" and the right time zone
```

The application stores UTC and displays local time. It doesn't depend on the system time zone beyond display.

### 5.2 Automatic security updates

```bash
sudo dpkg-reconfigure -plow unattended-upgrades      # answer Yes
sudo tee /etc/apt/apt.conf.d/52inventory >/dev/null <<'EOF'
Unattended-Upgrade::Automatic-Reboot "true";
Unattended-Upgrade::Automatic-Reboot-Time "04:30";
EOF
sudo unattended-upgrade --dry-run --debug 2>&1 | tail -n 5
```

Debian's default configuration applies only Debian security updates. The Node.js and Caddy repositories (steps 6–7) are **not** upgraded automatically, which is what we want: those are upgraded on purpose, together with an application release. A reboot at 04:30 is safe because every service starts at boot (NF-4). Without internet the job fails and tries again the next day.

### 5.3 Logs and disk health

```bash
sudo mkdir -p /etc/systemd/journald.conf.d
sudo tee /etc/systemd/journald.conf.d/10-inventory.conf >/dev/null <<'EOF'
[Journal]
Storage=persistent
SystemMaxUse=1G
EOF
sudo systemctl restart systemd-journald
sudo systemctl enable --now smartmontools fstrim.timer
```

## 6. Accounts, Directories and the Database

### 6.1 Service account and layout

The application runs as an unprivileged system user, `inventory`. The layout follows design §15 (releases side by side, a `current` symlink):

```bash
sudo adduser --system --group --home /var/lib/inventory inventory

sudo install -d -o root -g root      -m 0755 /opt/inventory /opt/inventory/releases /opt/inventory/setup
sudo install -d -o root -g inventory -m 0750 /etc/inventory
sudo install -d -o inventory -g inventory -m 0750 /var/lib/inventory /var/lib/inventory/db /var/lib/inventory/backups
```

| Path | Owner | Contents |
| --- | --- | --- |
| `/opt/inventory/releases/<version>/` | root, read-only to the service | Built server, web client files, APK (one release archive, §15) |
| `/opt/inventory/current` | root | Symlink to the live release |
| `/opt/inventory/setup/` | root | The plain-HTTP `/setup` page and root certificate (risk 5) |
| `/etc/inventory/server.env` | root:inventory 0640 | Service settings |
| `/var/lib/inventory/db/` | inventory 0750 | `inventory.sqlite` plus its `-wal` and `-shm` files |
| `/var/lib/inventory/backups/` | inventory 0750 | Hourly local backups (§12.1) |

```bash
sudo tee /etc/inventory/server.env >/dev/null <<'EOF'
NODE_ENV=production
INVENTORY_HOST=127.0.0.1
INVENTORY_PORT=3000
INVENTORY_DB_PATH=/var/lib/inventory/db/inventory.sqlite
INVENTORY_BACKUP_DIR=/var/lib/inventory/backups
EOF
sudo chown root:inventory /etc/inventory/server.env && sudo chmod 0640 /etc/inventory/server.env
```

The variable names are a proposal for M2's configuration loader. Keep them in step with it.

### 6.2 The database (design §4.3)

**There is no database server to install.** The design uses SQLite, embedded in the application through `better-sqlite3`, which ships its own SQLite build with FTS5. The database file is created and its schema built by the Drizzle migrations when the server first starts (M1). Preparing the host for it means:

1. **A local directory on the SSD**, as created above. The database must **never** be placed on the NAS or any network share: WAL mode needs a local file system, and network file locking can corrupt it. The NAS receives only backup copies.
2. **The `sqlite3` command-line tool** (installed in step 2.3), used for maintenance, integrity checks and the restore procedure (`docs/restore.md`, M8). Its SQLite version can differ from the application's. Both read the same file format.
3. **A smoke test on the target directory**, as the service user, with the design's settings:

```bash
sudo -u inventory sqlite3 /var/lib/inventory/db/smoke.sqlite <<'EOF'
PRAGMA journal_mode=WAL;
PRAGMA synchronous=FULL;
PRAGMA foreign_keys=ON;
CREATE VIRTUAL TABLE t USING fts5(name);
INSERT INTO t VALUES ('Spaghetti sauce'), ('AA batteries');
SELECT name FROM t WHERE t MATCH 'sauce';
PRAGMA integrity_check;
EOF
sudo rm /var/lib/inventory/db/smoke.sqlite*
```

Expected output: `wal`, `Spaghetti sauce`, `ok`. `synchronous=FULL` relies on the drive honouring flushes, which NVMe and SATA SSDs do. There is nothing to tune.

## 7. Node.js, Caddy and the "Hello" Service

### 7.1 Node.js LTS

From the NodeSource repository, pinned to one major version (Debian's own `nodejs` package is older than the design needs):

```bash
NODE_MAJOR=24        # set to the current Active LTS (see 0.2)
sudo install -d -m 0755 /etc/apt/keyrings
curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key \
  | sudo gpg --dearmor -o /etc/apt/keyrings/nodesource.gpg
echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_${NODE_MAJOR}.x nodistro main" \
  | sudo tee /etc/apt/sources.list.d/nodesource.list
sudo apt update && sudo apt install -y nodejs
node --version
```

Use the same major version in CI and on developer machines (record it in `.nvmrc` and `engines` in M0). Native modules (`better-sqlite3`, `@napi-rs/canvas`) are installed from prebuilt binaries for that version.

### 7.2 Caddy

From Caddy's official repository:

```bash
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/gpg.key' \
  | sudo gpg --dearmor -o /usr/share/keyrings/caddy-stable-archive-keyring.gpg
curl -1sLf 'https://dl.cloudsmith.io/public/caddy/stable/debian.deb.txt' \
  | sudo tee /etc/apt/sources.list.d/caddy-stable.list
sudo apt update && sudo apt install -y caddy
```

`/etc/caddy/Caddyfile` (this becomes `deploy/Caddyfile`):

```caddyfile
{
	# Local CA only. Caddy runs as the 'caddy' user and must not try to
	# add its root to this machine's trust store.
	skip_install_trust
}

inventory.home.arpa, 192.168.1.20 {
	tls internal
	encode zstd gzip

	handle /api/* {
		reverse_proxy 127.0.0.1:3000
	}
	handle {
		# Replaced in M4 by: root * /opt/inventory/current/web + try_files + file_server
		respond "Inventory server: web client not deployed yet." 200
	}
}

# Plain HTTP: only the certificate setup page; everything else goes to HTTPS.
http://inventory.home.arpa, http://192.168.1.20 {
	handle /setup* {
		root * /opt/inventory
		file_server
	}
	handle {
		redir https://{host}{uri} permanent
	}
}
```

```bash
sudo caddy validate --config /etc/caddy/Caddyfile --adapter caddyfile
sudo systemctl reload caddy
```

Caddy creates its local CA on first use. The root certificate is valid for 10 years. Caddy renews the server certificates itself, without internet. The CA lives in `/var/lib/caddy/.local/share/caddy/pki/authorities/local/`.

### 7.3 Back up the CA now

If the CA's root key is lost, every PC and phone must have a new certificate installed. Copy it off the machine **today**, before any device trusts it. `inventory-admin backup-config` automates this in M8.

```bash
sudo tar czf ~/caddy-pki-$(date +%F).tgz -C /var/lib/caddy/.local/share/caddy pki
# then from Windows:  scp invadmin@192.168.1.20:caddy-pki-*.tgz .
# store it offline (USB stick in a drawer / password manager attachment) and delete the copy on the server
```

Treat this file as a secret: anyone who has `root.key` can impersonate any site to devices that trust it.

### 7.4 "Hello" server and its systemd unit

A throwaway release that proves the service wiring. M2's Fastify server replaces it in the same place.

```bash
sudo install -d /opt/inventory/releases/0.0.0-hello/server
sudo tee /opt/inventory/releases/0.0.0-hello/server/main.js >/dev/null <<'EOF'
const http = require('node:http');
const server = http.createServer((req, res) => {
  if (req.url === '/api/v1/health') {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', version: '0.0.0-hello', time: new Date().toISOString() }));
  } else {
    res.writeHead(404).end();
  }
});
server.listen(Number(process.env.INVENTORY_PORT), process.env.INVENTORY_HOST);
process.on('SIGTERM', () => server.close(() => process.exit(0)));
EOF
sudo ln -sfn /opt/inventory/releases/0.0.0-hello /opt/inventory/current
```

`/etc/systemd/system/inventory-server.service` (this becomes `deploy/inventory-server.service`):

```ini
[Unit]
Description=Household inventory server
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=inventory
Group=inventory
EnvironmentFile=/etc/inventory/server.env
WorkingDirectory=/opt/inventory/current
ExecStart=/usr/bin/node /opt/inventory/current/server/main.js
Restart=on-failure
RestartSec=2
# Graceful stop: finish in-flight requests and checkpoint the WAL (§12.3)
KillSignal=SIGTERM
TimeoutStopSec=30

# Hardening: the service can write only its data directory
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ReadWritePaths=/var/lib/inventory
UMask=0027

[Install]
WantedBy=multi-user.target
```

```bash
sudo systemctl daemon-reload
sudo systemctl enable --now inventory-server
curl -s http://127.0.0.1:3000/api/v1/health
curl -s --cacert /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt https://inventory.home.arpa/api/v1/health
```

## 8. UPS (NUT) – can wait until M8

This is in the M8 plan, but it is host configuration only. Do it now if the UPS is already connected by USB:

```bash
sudo apt install -y nut
sudo nut-scanner -U                       # shows the UPS's driver and IDs
```

| File | Content |
| --- | --- |
| `/etc/nut/nut.conf` | `MODE=standalone` |
| `/etc/nut/ups.conf` | `[home]` / `driver = usbhid-ups` / `port = auto` / `desc = "Household UPS"` |
| `/etc/nut/upsd.conf` | `LISTEN 127.0.0.1 3493` (localhost only) |
| `/etc/nut/upsd.users` | `[upsmon]` / `password = <random>` / `upsmon primary` |
| `/etc/nut/upsmon.conf` | `MONITOR home@localhost 1 upsmon <random> primary` and `SHUTDOWNCMD "/sbin/shutdown -h +0"` |

```bash
sudo systemctl restart nut-driver-enumerator nut-server nut-monitor
sudo systemctl enable nut-server nut-monitor
upsc home@localhost ups.status            # OL = on line power, OB = on battery
```

There is one catch to check in the M8 pulled-plug test. After a low-battery shutdown, the UPS must actually **cut its output** and turn it back on when mains power returns. Otherwise the server never sees the power loss that *Auto Power ON* responds to, and it stays off. Debian's NUT package tells the UPS to power off at the end of shutdown, but some UPS models need `offdelay`/`ondelay` set in `ups.conf`.

## 9. NAS Share – waits for D3

Once D3 settles the NAS, share, protocol and account, mount the share at `/mnt/nas/inventory` so a missing NAS can never block boot (backups continue locally and retry, §12.1). For SMB:

```bash
sudo apt install -y cifs-utils
# /etc/inventory/nas.cred (root, 0600): username=... / password=...
# /etc/fstab:
# //nas.home.arpa/inventory  /mnt/nas/inventory  cifs  credentials=/etc/inventory/nas.cred,uid=inventory,gid=inventory,file_mode=0640,dir_mode=0750,_netdev,nofail,x-systemd.automount,x-systemd.mount-timeout=10  0 0
```

Add `/mnt/nas/inventory` to the unit's `ReadWritePaths` when the backup job arrives.

## 10. Trust the Certificate on the Clients (risk 5)

Publish the root certificate (public, safe to share) on the setup page:

```bash
sudo cp /var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt /opt/inventory/setup/inventory-root.crt
sudo chmod 0644 /opt/inventory/setup/inventory-root.crt
echo '<!doctype html><title>Inventory setup</title><h1>Inventory setup</h1><p><a href="inventory-root.crt">Download the certificate</a></p>' \
  | sudo tee /opt/inventory/setup/index.html >/dev/null
```

This is the draft `/setup` page. M0 replaces it with the illustrated instructions.

- **Windows PC:** download `http://192.168.1.20/setup/inventory-root.crt`, then in PowerShell run `certutil -user -addstore Root .\inventory-root.crt` and accept the prompt. Edge and Chrome use the Windows store. Firefox does too on Windows, by default (`security.enterprise_roots.enabled`).
- **Android phone:** download the same file in Chrome, then *Settings › Security & privacy › More security settings › Encryption & credentials › Install a certificate › CA certificate* (wording varies by manufacturer). Chrome trusts it. The Ionic app trusts it through its network security config (M6).

## 11. Verify (M0 host exit)

| # | Check | How |
| --- | --- | --- |
| 1 | Health over HTTPS, no warnings, from the PC | Browser: `https://inventory.home.arpa/api/v1/health` (or the IP) |
| 2 | Same from the phone | Chrome on Android, on home Wi-Fi |
| 3 | Not reachable from outside | From a phone on mobile data, the address doesn't answer; router shows no forwarding |
| 4 | Survives reboot | `sudo reboot`; check 1 again with no manual steps |
| 5 | Starts after power loss, without internet | Unplug the router's WAN cable, pull the mini-PC's power, plug it back in: it powers on and check 1 passes (D5) |
| 6 | Time is right offline | After check 5: `timedatectl` and `chronyc tracking` |
| 7 | Only expected ports open | `sudo ss -tlnp`: 22, 80, 443 on all addresses; 3000 (and 3493 if NUT) on 127.0.0.1 only |
| 8 | CA backup is stored off the box | You can find the `.tgz` from step 7.3 |

When all eight pass, the host is ready for M1. From then on, changes reach it through release archives in `/opt/inventory/releases/` and the `current` symlink, and later through `inventory-admin upgrade` (M8).
