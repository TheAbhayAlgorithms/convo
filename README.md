# Convo

Invite-only, login-only private 1-on-1 chat and group messaging app built with Next.js 16, React 19, and PostgreSQL / Supabase.

## Key Features

- **Login-Only Authentication**: No self-registration. Users sign in with admin-issued `userId` and `pin` (`crypto.scryptSync` + per-user salt).
- **Admin Console (`/admin`)**: Protected by `ADMIN_SECRET` (or local `data/admin.secret`) to create users, reset PINs, toggle access, and delete accounts.
- **1-on-1 Chats & Invite-Only Groups**: Server-enforced membership (`403` for non-members/pending invites), accept/decline flow, and admin role management.
- **Realtime & Web Push**: Supabase Realtime updates plus `web-push` VAPID notifications.
- **Cursor Pagination**: Deterministic `(createdAt, id)` ordering with `limit=30` cursor pagination.

## Tech Stack

- **Framework**: Next.js 16 (App Router), React 19, ESM (`"type": "module"`)
- **Database & Realtime**: PostgreSQL (`pg`), Supabase (`@supabase/supabase-js`)
- **Push & Testing**: `web-push`, Node.js built-in test runner (`node --test`)

## Prerequisites

- Node.js 22.x (`engines: "22.x"`) and npm
- PostgreSQL / Supabase project

## Installation & Running

```bash
git clone https://github.com/TheAbhayAlgorithms/convo.git
cd convo
npm install
cp .env.example .env.local
npm run dev
```

Available scripts in `package.json`:

- `npm run dev` — Start development server
- `npm run build` — Build for production
- `npm run start` — Start production server
- `npm test` — Run tests (`node --test tests/app.test.js`)

## Environment Variables

See `.env.example`:

| Variable | Purpose |
| :--- | :--- |
| `DATABASE_URL` | PostgreSQL connection string |
| `ADMIN_SECRET` | Secret protecting `/admin` |
| `NEXT_PUBLIC_SUPABASE_URL` / `SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Supabase anonymous key |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY` / `VAPID_PUBLIC_KEY` | Web Push public key |
| `VAPID_PRIVATE_KEY` | Web Push private key |
| `VAPID_SUBJECT` | Web Push contact URI |

## Tests

```bash
npm test
```

## Folder Structure

```text
.
├── api/            # Serverless/API handlers
├── migrations/     # SQL database migrations
├── public/         # Static assets and service worker
├── src/            # Next.js app, lib/db.js, lib/auth.js, lib/push.js, realtime clients
├── tests/          # Node test suite (tests/app.test.js)
└── .env.example    # Environment variable template
```

## Contributing

1. Fork the repository and create a feature branch.
2. Run `npm test` and `npm run build` before opening a pull request.
