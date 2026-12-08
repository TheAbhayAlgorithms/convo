# SendIt

An invite-only, login-only real-time 1-on-1 chatting application. Only users explicitly added by an administrator can sign in using a unique **User ID** and **PIN / Access Code**—there is no self-registration or "Create Account" flow.

---

## Features

- **Login-Only Authentication**: No sign-up or registration endpoints. Users sign in with an admin-issued `userId` and `pin` (hashed with `crypto.scryptSync` + per-user random salt).
- **Admin Console (`/admin`)**:
  - Protected by `ADMIN_SECRET` (or auto-generated `data/admin.secret` locally).
  - Add approved users with auto-generated (`USR-XXXX` / 6-digit PIN) or custom User IDs and PINs.
  - One-click copy of issued credentials, live online/offline status, last seen timestamps.
  - **Reset PIN** (generates a new PIN, invalidates existing sessions, and disconnects active sockets).
  - **Enable / Disable** or **Delete** users with immediate session revocation.
- **Real-Time 1-on-1 Chat**:
  - WebSocket (`/ws`) delivery with typing indicators, online presence dots, unread badges, and 25-second proxy keepalive heartbeats.
  - Automatic HTTP polling fallback (`GET`/`POST /api/chat/messages`) for serverless hosts like Vercel.
- **Database Persistence**:
  - **PostgreSQL (`DATABASE_URL`)**: Automatically used when `DATABASE_URL` is set (e.g., Supabase Pooler) for persistent production storage.
  - **SQLite (`node:sqlite`)**: Used automatically for local development when `DATABASE_URL` is not set (with a pure-JS JSON fallback if `node:sqlite` is unavailable).
- **UI**: Matte black & lime-lemon interface with a persistent **Dark / Light** theme toggle.

---

## Tech Stack

- **Runtime**: Node.js (`22.x`)
- **Backend**: Express 5 (`express`), WebSockets (`ws`), PostgreSQL (`pg`), built-in `node:sqlite`
- **Frontend**: Static HTML, CSS, and vanilla JavaScript (`public/`)
- **Testing**: Node.js built-in test runner (`node:test`)

---

## Project Structure

```text
├── api/
│   └── index.js              # Vercel serverless entrypoint (restores rewritten /api/* paths)
├── public/
│   ├── index.html            # User login & 1-on-1 chat interface
│   ├── app.js                # Chat client, WebSocket + HTTP polling fallback, theme toggle
│   ├── admin.html            # Admin console UI
│   ├── admin.js              # Admin console client logic
│   ├── styles.css            # Dark/Light theme styles
│   ├── design-showcase.html  # Standalone pure HTML/CSS UI showcase
│   └── design-showcase.css   # Standalone showcase stylesheet
├── src/
│   ├── createApp.js          # Express routes, auth middleware, WebSocket server
│   ├── auth.js               # scrypt PIN hashing, session tokens, admin secret resolution
│   ├── db.js                 # Unified async adapter (PostgreSQL / SQLite / JSON fallback)
│   └── json-db.js            # Pure-JS JSON-file fallback store
├── tests/
│   └── app.test.js           # Integration tests
├── server.js                 # Local / persistent Node server entrypoint
├── vercel.json               # Vercel routing configuration
└── package.json
```

---

## Local Setup

1. **Install dependencies**:
   ```bash
   npm install
   ```

2. **Start the server**:
   ```bash
   npm start
   ```
   The terminal will print the server URL, Admin Console URL (`/admin`), and the Admin Key (saved in `data/admin.secret` if `ADMIN_SECRET` is not set).

3. **Run tests**:
   ```bash
   npm test
   ```

---

## Environment Variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `ADMIN_SECRET` | Recommended | Auto-generated in `data/admin.secret` | Password required to unlock `/admin`. |
| `DATABASE_URL` | For Vercel / Postgres | Local SQLite (`data/sendit.db`) | PostgreSQL connection URI (e.g., Supabase Session/Transaction Pooler). |
| `PORT` | No | `3000` | HTTP server port (local / persistent hosts). |
| `HOST` | No | `0.0.0.0` | Network interface to bind. |

---

## Deploying to Vercel (with Supabase)

1. **Database (Supabase)**:
   - In Supabase, open **Connect → Session pooler** (or **Transaction pooler**) and copy the PostgreSQL URI (`...pooler.supabase.com...`).
   - *(Note: Do not use the Direct `db.*.supabase.co` URI on Vercel, as it is IPv6-only.)*
2. **Vercel Environment Variables**:
   - `ADMIN_SECRET`: Your chosen admin password for `/admin`.
   - `DATABASE_URL`: Your Supabase Pooler connection URI.
3. **Build Settings**:
   - Leave **Framework Preset** as `Other` and **Output Directory** empty/default so Vercel builds both `public/` and `api/index.js` via `vercel.json`.
4. **Deploy**: Push to `main` (or click **Redeploy** after updating environment variables).

> **Note**: For native WebSockets (`/ws`) without HTTP polling, you can deploy this repository directly to a persistent Node.js host such as **Render** or **Railway**.

---

## API Endpoints

- `GET /healthz` — Health check (`{ "ok": true }`)
- `POST /api/auth/login` — User login (`{ userId, pin }`)
- `POST /api/auth/logout` — User logout
- `GET /api/auth/me` — Current authenticated user
- `POST /api/admin/login` — Admin login (`{ secret }`)
- `POST /api/admin/logout` — Admin logout
- `GET /api/admin/users` — List all users and presence
- `POST /api/admin/users` — Create user and issue User ID + PIN
- `PATCH /api/admin/users/:userId` — Update display name or enable/disable user
- `POST /api/admin/users/:userId/reset-pin` — Reset PIN and revoke active sessions
- `DELETE /api/admin/users/:userId` — Delete user
- `GET /api/chat/bootstrap` — Load current user and active contacts
- `GET /api/chat/messages?dmWith=<userId>` — Fetch 1-on-1 message history
- `POST /api/chat/messages` — Send a 1-on-1 message (HTTP fallback)
