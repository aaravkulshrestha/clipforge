# Hosting Clip Farm for free

Clip Farm is heavier than a typical website. It runs Whisper (speech-to-text), FFmpeg (video rendering) and
OpenCV, keeps uploaded videos on disk, and runs jobs that take minutes. That rules out most "free hosting":

| Option | Verdict |
|---|---|
| **Oracle Cloud Always Free VM** (4 CPU cores, 24 GB RAM, 200 GB disk, forever free) | **Recommended.** Big enough for the whole app, always on, real HTTPS domain. No GPU, so transcription is slower than on your laptop. |
| **Your own laptop + a tunnel** | Free and fastest (uses your RTX GPU), but the site is only up while the laptop is on and awake. See the end of this guide. |
| Vercel / Netlify / Render / Railway / Koyeb free tiers | Not suitable for the backend: 512 MB RAM, no lasting disk, request time limits. (The frontend alone would run on Vercel, but uploads need the backend on the same domain, so keep it all in one place.) |

---

## Option A: Oracle Cloud Always Free (recommended)

### 1. Create the account
1. Sign up at <https://www.oracle.com/cloud/free/>. A card is required for identity verification; Always Free resources are not charged.
2. Pick a **home region** close to you and your users (e.g. *India South (Hyderabad)* or *India West (Mumbai)*). It can't be changed later.

### 2. Create the server
1. Console → **Compute → Instances → Create instance**.
2. **Image:** Canonical **Ubuntu 24.04**.
3. **Shape:** *Ampere* → **VM.Standard.A1.Flex**, **4 OCPUs, 24 GB memory** (the full free allowance).
4. **Boot volume:** set it to **150–200 GB** (free up to 200 GB total). Videos need room.
5. **SSH keys:** "Generate a key pair for me" and **download the private key** (keep it safe).
6. Create. If you see *"Out of capacity"*, try another availability domain or try again later (ARM capacity comes and goes).
7. Note the instance's **public IP address**.

### 3. Open the web ports (80 and 443)
Oracle blocks them in two places:
1. Console → the instance → **Subnet → Security list → Add ingress rules**: source `0.0.0.0/0`, TCP, destination ports **80** and **443**.
2. On the server (step 5 shows how to log in), Ubuntu's own firewall:
   ```bash
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 80 -j ACCEPT
   sudo iptables -I INPUT 6 -m state --state NEW -p tcp --dport 443 -j ACCEPT
   sudo netfilter-persistent save
   ```

### 4. Get a free domain name
HTTPS needs a domain. Free option: <https://www.duckdns.org>. Sign in, create e.g. `myclips` → `myclips.duckdns.org`, and set its IP to the server's public IP.

### 5. Log in to the server and install Docker
From PowerShell on your PC (use the key you downloaded):
```powershell
ssh -i C:\path\to\ssh-key.key ubuntu@<PUBLIC_IP>
```
Then on the server:
```bash
curl -fsSL https://get.docker.com | sudo sh
sudo usermod -aG docker ubuntu
exit   # log out and back in so the docker group applies
```

### 6. Copy the code to the server
On your PC, zip the project **without** the heavy local folders (they're rebuilt on the server):
```powershell
cd C:\path\to\parent-folder
tar --exclude=.venv --exclude=node_modules --exclude=.next --exclude=data --exclude=__pycache__ --exclude=.env -czf clipforge.tgz clipforge
scp -i C:\path\to\ssh-key.key clipforge.tgz ubuntu@<PUBLIC_IP>:~
```
(`tar` is built into Windows 10/11. Your local `.env` is left out on purpose: the server gets its own.)
On the server: `tar -xzf clipforge.tgz && cd clipforge`

*(Alternative: push the project to a **private** GitHub repo and `git clone` it on the server. Easier for updates.)*

### 7. Configure
```bash
cp .env.example .env
nano .env
```
Set at least:
```ini
DOMAIN=myclips.duckdns.org
FRONTEND_URL=https://myclips.duckdns.org
ENVIRONMENT=production
COOKIE_SECURE=true
SECRET_KEY=<paste output of: python3 -c "import secrets;print(secrets.token_urlsafe(48))">
ADMIN_EMAILS=you@example.com
DEV_UNLIMITED=false

# No GPU on this server
WHISPER_DEVICE=cpu
WHISPER_COMPUTE_TYPE=int8
WORKER_CONCURRENCY=1          # one video at a time: each job uses all 4 cores

# Optional but recommended: smarter clip picking with Groq's free API (https://console.groq.com → API Keys)
LLM_BASE_URL=https://api.groq.com/openai/v1
LLM_API_KEY=<your groq key>
LLM_MODEL=llama-3.1-8b-instant
```
Save with `Ctrl+O`, `Enter`, `Ctrl+X`.

### 8. Start it
```bash
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build
```
The first build takes 10–20 minutes. Then open **https://myclips.duckdns.org**. Caddy fetches the HTTPS certificate automatically in the first minute.
**Register your account first**: the first account becomes the admin. Set the free-plan limits in the Admin page before sharing the link.

The first Hindi (non-English) video downloads the large speech model (~1.6 GB) once.

### Everyday commands (run in `~/clipforge` on the server)
| Task | Command |
|---|---|
| See logs | `docker compose logs -f --tail 100 api worker` |
| Restart | `docker compose -f docker-compose.yml -f docker-compose.prod.yml restart` |
| Update after copying new code | `docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d --build` |
| Back up the database | `docker compose exec db pg_dump -U clipforge clipforge > backup.sql` |
| Disk space | `df -h /` |

Uploaded source videos are deleted automatically after the retention window (Admin page), which keeps the disk from filling.

### What to expect
- **Speed:** CPU-only. English uses the small model and is reasonably quick; Hindi uses large-v3-turbo, which on 4 ARM cores is likely several times slower than on your laptop's GPU (I couldn't measure that hardware here). Rendering clips is CPU work too.
- **One job at a time** with `WORKER_CONCURRENCY=1`; other users' jobs wait in the queue.

---

## Option B: host from your own laptop (free, uses your GPU)

Run the app as you do now, and expose it with a tunnel so others can reach it:
- **Cloudflare Tunnel** (free, needs a domain on Cloudflare): note the free plan rejects uploads over **100 MB**, which rules out most videos.
- **Tailscale Funnel** (free): gives a public `https://<name>.ts.net` address. Check its current limits before relying on it.

Either way: the laptop must stay on and awake, and anyone using the site uses your home internet upload speed. It's good for showing friends; for real users, Option A is better.

---

## Before you share it publicly
- Keep **Rights confirmation** on: users must confirm they own the videos they upload.
- Set sensible free limits (minutes, clips, upload size) in **Admin**.
- Don't set `DEV_UNLIMITED=true` in production.
