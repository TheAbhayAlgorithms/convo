import Link from 'next/link';
import { BrandLogo } from '../components/BrandLogo.jsx';

export default function NotFound() {
  return (
    <section className="auth-screen">
      <div className="auth-card" style={{ textAlign: 'center' }}>
        <div className="brand" style={{ flexDirection: 'column', justifyContent: 'center', marginBottom: 14 }}>
          <BrandLogo variant="stacked" markSize={46} clearSpace />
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
