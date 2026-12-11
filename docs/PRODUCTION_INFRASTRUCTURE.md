# ViralLens — Production Infrastructure & Cost Analysis

## 1. Selected Production Architecture

| Layer                               | Selected Provider                                        | Tier                                                                  | Monthly Cost                                      | Why Selected                                                                                                                                                                                                                          |
| :---------------------------------- | :------------------------------------------------------- | :-------------------------------------------------------------------- | :------------------------------------------------ | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Frontend (`apps/web`)**           | **Vercel** (`virallense.vercel.app`)                     | Hobby (`$0`) or Pro (`$20`/seat)                                      | **$0** _(non-commercial)_                         | Native Next.js 15 App Router SSR/middleware support, automatic HTTPS, preview branches, and native Clerk `/__clerk` Vercel proxy support.                                                                                             |
| **Database (`pgvector`)**           | **Neon Managed PostgreSQL 16**                           | Free (`$0`) -> Launch (`$19+`)                                        | **$0**                                            | Permanent free tier (`1 GB` storage, `100 CU-hrs/mo`, up to `2 CU` / 8 GB RAM), native `pgvector` (HNSW/IVFFlat), scale-to-zero after 5m idle, **no 30-day expiry**.                                                                  |
| **Express API + Persistent Worker** | **Fly.io** _(or **Railway Hobby** / **Render Starter**)_ | Fly `$5/mo` credit (`~$1–$2` net) / Railway `$5/mo` / Render `$14/mo` | **~$1–$5** _(or **$0** on Oracle Always Free VM)_ | ViralLens requires an independent persistent `dist/worker.js` polling loop + `>=512 MB` RAM for `pdfjs-dist` + `@napi-rs/canvas` + Tesseract OCR. True 24/7 zero-sleep workers cannot run sustainably on `$0` Render/Koyeb web tiers. |
| **Private Object Storage**          | **Backblaze B2** (`us-east-005`)                         | Free (`0–10 GB`) + Pay-as-you-go                                      | **$0** _(<=10 GB)_                                | Already integrated via S3 SDK (`S3StorageProvider`); `10 GB` free storage and free egress up to `3×` monthly stored bytes (`$6.95/TB/mo` after).                                                                                      |
| **Authentication**                  | **Clerk Production**                                     | Free (`<=50,000 MRU`)                                                 | **$0**                                            | Supports Email/Password, Email OTP, Google OAuth, LinkedIn OAuth, JWT verification (`@clerk/express`), and `/__clerk` proxy.                                                                                                          |
| **LLM & Embeddings**                | **Google Gemini API**                                    | AI Studio Free or Tier-1 Pay-as-you-go                                | **$0–$2**                                         | Runs `gemini-2.5-flash` + `gemini-embedding-001` (`1536` dims). Pay-as-you-go Tier-1 is strongly recommended for commercial privacy & higher RPM/TPM.                                                                                 |

---

## 2. Detailed Provider Comparison & Free-Tier Limitations

### A. Managed PostgreSQL + `pgvector`

1. **Neon Free (Selected):**
   - **Limits:** `1 GB` storage, `100 CU-hrs/mo`, max `2 CU` (`8 GB` RAM), `5 GB` egress, `10` branches, `pgvector` included.
   - **Limitation:** Scales compute to zero after 5 minutes of inactivity, causing a ~`0.5–1.5s` cold-start latency on the first query after idle. At `1536` float4 dimensions + HNSW index + chunk text + metadata (`~8–12 KB`/chunk), `1 GB` comfortably holds ~`60,000–90,000` indexed document chunks before upgrading.
2. **Supabase Free (Alternative):**
   - **Limits:** `500 MB` DB storage, `5 GB` egress, `pgvector` supported.
   - **Why Rejected:** Pauses after **7 days** of inactivity and offers half the storage (`500 MB`) of Neon.
3. **Render Postgres Free (Rejected):**
   - **Why Rejected:** Free Postgres databases are **permanently deleted after 30 days**.

### B. Express API & Persistent Background Worker

1. **Render:**
   - **Limits:** Free web service (`512 MB` RAM, `<1 vCPU`) **sleeps after 15 minutes idle**, causing slow cold starts on first API request. Background workers (`virallens-worker`) require Starter paid instances (**\$7/mo** each; **\$14/mo** for always-on Starter API + Starter Worker).
   - **Use Case:** Best push-button Blueprint (`render.yaml`) if a predictable **\$7–\$14/mo** managed PaaS budget is approved.
2. **Fly.io:**
   - **Limits:** Includes a recurring **$5/mo free credit** with credit card on file (up to 3 shared-cpu-1x machines). Does **not** sleep machines automatically (`auto_stop_machines = "off"`).
   - **Cost Reality:** Two always-on `512 MB` `shared-cpu-1x` machines (API + independent Worker) cost ~`~$6.20–$6.50/mo` gross (`~$1.20–$1.50/mo` net after the `$5` credit). Running `256 MB` is cheaper (`$0` net) **but risks OOM during Tesseract OCR + `@napi-rs/canvas` PDF rasterization**, so `512 MB` with `WORKER_CONCURRENCY=1` is strongly recommended.
3. **Railway:**
   - **Limits:** Free tier gives only `$1/mo` credit (after a one-time 30-day `$5` trial) and sleeps after 5–10 minutes of outbound inactivity; persistent worker DB polling consumes credits quickly. **Hobby (`$5/mo` minimum)** includes `$5` usage credit and `512 MB` (`0.5 GB`) per service cleanly for low-traffic launch.
4. **Koyeb Eco (Rejected):**
   - **Limits:** `0.1 vCPU`, `512 MB` RAM, scales to zero after 1 hour. Unsuitable for persistent polling workers and CPU-intensive OCR.
5. **Oracle Cloud Always Free VM (Best Pure `$0` Alternative):**
   - **Limits:** Up to `4` Ampere ARM OCPUs and `24 GB` RAM permanently free (requires card verification; availability varies by region). Requires managing Linux, Docker Compose/systemd, and TLS reverse proxy (Caddy/Nginx).

### C. Gemini API Free Tier vs Paid Tier-1 Caveat

- **Free Tier (`$0`):** Strict rate caps (~`5–15 RPM`, `500–1,500 RPD` depending on model), and Google's free AI Studio terms permit human/automated prompt review to improve models.
- **Tier-1 Billing (`$0` fixed fee + token pricing):** Removes training/prompt-review retention under paid API terms and raises quotas significantly so batch embedding (`EMBEDDING_BATCH_SIZE=32`) and RAG requests rarely hit `429`.

---

## 3. Scaling & Migration Path

1. **Stage A (Launch, 0–50 users): `$0–$5/mo`**
   - Vercel Hobby + Neon Free + Fly.io/Railway (`512 MB` API + `512 MB` Worker, `WORKER_CONCURRENCY=1`) + Backblaze B2 `<10 GB` + Clerk Free + Gemini.
2. **Stage B (Commercial Growth, 50–1,000+ active users): `~$50–$90/mo`**
   - Upgrade **Vercel Pro** (`$20/mo` — required for commercial projects & higher bandwidth).
   - Upgrade **Neon Launch** (`~$19/mo`+ usage for compute autoscaling, always-on pool, larger vector storage & PITR backups).
   - Scale API & Worker independently to `1–2 GB` RAM instances (`WORKER_CONCURRENCY=2–4`), add **Upstash Redis** for distributed API rate limiting across multiple API replicas.
   - Enable **Clerk Pro** (`$25/mo`) if custom branding, passkeys, or MFA enforcement are required, and attach a branded custom domain (replacing `virallense.vercel.app/__clerk` proxy with Clerk custom domain DNS).
   - Add **Gemini Tier-1+** billing with monitored token budgets.
