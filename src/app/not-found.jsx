import Link from 'next/link';

export default function NotFound() {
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
        <h2 style={{ fontSize: 18, marginBottom: 8 }}>Page not found</h2>
        <p className="auth-subtitle" style={{ marginBottom: 20 }}>
          The page you requested does not exist or has moved.
        </p>
        <Link href="/" className="btn btn-primary" style={{ textDecoration: 'none', display: 'inline-flex', justifyContent: 'center' }}>
          Back to Convo
        </Link>
      </div>
    </section>
  );
}
