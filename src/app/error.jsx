'use client';

import Link from 'next/link';

export default function GlobalError({ reset }) {
  return (
    <section className="auth-screen">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <div className="brand" style={{ flexDirection: 'column', justifyContent: 'center', marginBottom: 16, gap: 10 }}>
          <img
            src="/logo.png?v=2"
            alt="Convo logo"
            width={52}
            height={52}
            style={{ objectFit: 'contain' }}
          />
          <h1>Convo</h1>
        </div>
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>Something went wrong</h2>
        <p className="auth-subtitle" style={{ marginBottom: 20 }}>
          An unexpected error occurred in Convo. Please try again.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center' }}>
          <button type="button" className="btn btn-primary" onClick={() => reset?.()}>
            Try Again
          </button>
          <Link href="/" className="btn btn-secondary" style={{ textDecoration: 'none', display: 'inline-flex', alignItems: 'center' }}>
            Home
          </Link>
        </div>
      </div>
    </section>
  );
}
