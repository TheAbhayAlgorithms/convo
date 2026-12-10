# Convo

An invite-only, login-only private 1-on-1 chat and groups application built with **Next.js 16**, **React 19**, and **PostgreSQL / Supabase**. Only users explicitly added by an administrator can sign in using a unique **User ID** and **PIN / Access Code**—there is no self-registration or "Create Account" flow.

---

## Features

- **Login-Only Authentication**: No sign-up endpoints. Users sign in with an admin-issued `userId` and `pin` (hashed with `crypto.scryptSync` + per-user random salt).
- **Admin Console (`/admin`)**:
  - Protected by `ADMIN_SECRET` (or auto-generated `data/admin.secret` locally).
  - Add approved users with auto-generated (`USR-XXXX` / 6-digit PIN) or custom User IDs and PINs.
  - Copy credentials, view online status & last seen, **Reset PIN** (revokes old sessions), **Enable / Disable**, or **Delete** users.
- **1-on-1 Chats & Invite-Only Groups**:
  - Direct messages and private groups with **Accept / Decline** invites.
  - Pending users and non-members are blocked on the server (`403`) from reading, sending, reacting, searching, or receiving group messages, files, previews, or realtime events.
  - Group Info panel lists **Admins → Members → Pending** with `(You)` badge, rename, add/remove members, and leave (auto-promoting longest-standing member if the last admin leaves).
- **Rich Messaging**:
  - Instant optimistic sending with **Retry** / **Delete** on failure, deterministic `(createdAt, id)` ordering, and `limit=30` cursor pagination (`beforeId`).
  - Date separators (`Today`, `Yesterday`, date) and 5-minute message grouping.
  - **Replies** (desktop hover button & mobile swipe-right, quoted preview, tap to jump & highlight).
  - **Edit & Soft-Delete** own messages (`(edited)`, `"This message was deleted"`, server/DB ownership checks).
  - **Emoji Reactions** (one per emoji per user, counts, realtime sync).
  - **Search** across joined sidebar chats and within the active conversation.
  - **Attachments & Profile Photos**: 5 MB (`MAX_ATTACHMENT_BYTES`) limit enforced on client and server, private HMAC-signed attachment URLs, and avatar upload/crop/remove with initial-letter fallback.
- **Realtime & Reconnection**:
  - Supabase Realtime Broadcast over server-issued HMAC-signed channel topics (1 sidebar channel + 1 active conversation channel) with ephemeral 3-second typing indicators and automatic incremental `afterId` fallback when Supabase Realtime env vars are unset.
  - `"Reconnecting..."` banner on disconnect and automatic catch-up on reconnect or tab visibility.
- **Responsive UI & Installable PWA**:
  - Dark & Light themes, Source Serif 4 typography, mobile layout (`< 768px`) with 44px touch targets and safe-area support.
  - Static-only service worker (`public/sw.js`) and web app manifest (`public/manifest.webmanifest`)—never caches `/api/*`, messages, or private files.

- **PWA Install & Reinstall Note**: Existing installed PWAs from before the rename (`404null`) keep the old app name and icon on your home screen or dock until you uninstall and reinstall the app from `https://openconvo-chat.vercel.app`.

---

## Tech Stack

- **Framework**: Next.js 16 (`^16.0.0`, App Router), React 19 (`^19.0.0`)
- **Database**: PostgreSQL via `pg` (`DATABASE_URL` / Supabase Pooler), with local `node:sqlite` / `json-db.js` fallback when `DATABASE_URL` is unset
- **Realtime**: `@supabase/supabase-js` (`^2.120.0`) Broadcast channels
- **Testing**: Node.js built-in test runner (`node --test`)

---

## Project Structure

```text
├── migrations/
│   ├── 001_indexes_and_perf.sql   # Functional & composite indexes
│   ├── 002_replies.sql            # reply_to_id column & index
│   ├── 003_edit_delete.sql        # edited_at & deleted_at columns
│   ├── 004_reactions.sql          # message_reactions table
│   └── 005_profile_photos.sql     # users avatar columns
├── public/
│   ├── brand/                     # Canonical mark, wordmark & lockup SVGs (dark/light/mono)
│   ├── apple-touch-icon.png
│   ├── favicon.ico
│   ├── icon-192.png
│   ├── icon-512.png
│   ├── icon-maskable-512.png
│   ├── icon.svg
│   ├── manifest.webmanifest       # PWA manifest
│   ├── notification-badge.png
│   ├── og-image.png
│   └── sw.js                      # Static-only service worker
├── src/
│   ├── app/
│   │   ├── admin/page.jsx         # Admin console UI
│   │   ├── api/                   # Auth, Admin, Chat, Attachments, Profile, Healthz APIs
│   │   ├── error.jsx              # Branded error boundary
│   │   ├── globals.css
│   │   ├── layout.js
│   │   ├── not-found.jsx          # Branded 404 page
│   │   └── page.jsx               # Main chat SPA
│   ├── components/                # Avatar, AvatarCropModal, BrandLogo, EyeMorph, MessageRow, OtpInput, ThemeToggle
│   └── lib/                       # auth.js, config.js, db.js, json-db.js, realtime-client.js, realtime-server.js
└── tests/
    └── app.test.js
```

---

## Local Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Start development server**:
   ```bash
   npm run dev
   ```
   Or build and run in production mode:
   ```bash
   npm run build
   npm start
   ```
   Open `http://localhost:3000` for chat and `http://localhost:3000/admin` for the Admin Console (if `ADMIN_SECRET` is unset locally, the key is stored in `data/admin.secret`).

3. **Run tests**:
   ```bash
   npm test
   ```

---

## Environment Variables

| Variable | Required | Type in Vercel | Description |
| --- | --- | --- | --- |
| `ADMIN_SECRET` | Yes (prod) | Secret | Password required to unlock `/admin` and sign attachment/realtime tokens. |
| `DATABASE_URL` | Yes (prod) | Secret | Supabase PostgreSQL **Session/Transaction Pooler** URI (`...pooler.supabase.com...`). |
| `NEXT_PUBLIC_SUPABASE_URL` | For Realtime | Config | Supabase Project URL (`https://<ref>.supabase.co`). |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | For Realtime | Config | Supabase `anon` public key (safe for browser). |
| `SUPABASE_SERVICE_ROLE_KEY` | Recommended for Realtime | Secret | Server-only Supabase service role key for publishing Realtime broadcasts (never exposed to browser). |

---

## Database Migrations (Supabase)

Run these idempotent SQL migrations in order in your **Supabase SQL Editor** (none delete or reset existing data):

1. `migrations/001_indexes_and_perf.sql`
2. `migrations/002_replies.sql`
3. `migrations/003_edit_delete.sql`
4. `migrations/004_reactions.sql`
5. `migrations/005_profile_photos.sql`

---

## Deploying to Vercel

1. Set **Framework Preset** to **Next.js** (default).
2. Add the environment variables listed above in **Project Settings → Environment Variables**.
3. Apply the 5 SQL migrations in Supabase SQL Editor.
4. Deploy (`git push` or **Redeploy** in Vercel).

---

## Publishing a GitHub Release (`v1.0.0`)

```bash
git add .
git commit -m "Release v1.0.0"
git tag -a v1.0.0 -m "Convo v1.0.0"
git push origin main --follow-tags
```

Then on GitHub, go to **Releases → Draft a new release**, choose tag `v1.0.0`, enter title `Convo v1.0.0`, and click **Publish release** (or run `gh release create v1.0.0 --generate-notes`).
