'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { EyeMorph } from '../../components/EyeMorph.jsx';
import { BrandLogo } from '../../components/BrandLogo.jsx';
import { ThemeToggle } from '../../components/ThemeToggle.jsx';

async function api(url, options = {}) {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || `Request failed (${res.status})`);
  }
  return data;
}

export default function AdminPage() {
  const [checkingAuth, setCheckingAuth] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);

  const [secretInput, setSecretInput] = useState('');
  const [showSecret, setShowSecret] = useState(false);
  const [loginError, setLoginError] = useState('');

  const [users, setUsers] = useState([]);
  const [displayName, setDisplayName] = useState('');
  const [customUserId, setCustomUserId] = useState('');
  const [customPin, setCustomPin] = useState('');
  const [addError, setAddError] = useState('');
  const [credentialsBanner, setCredentialsBanner] = useState(null);
  const [copied, setCopied] = useState(false);
  const [announcement, setAnnouncement] = useState(null);
  const [announcementInput, setAnnouncementInput] = useState('');
  const [announcementError, setAnnouncementError] = useState('');

  const loadDashboard = useCallback(async () => {
    const [usersData, annData] = await Promise.all([
      api('/api/admin/users'),
      api('/api/admin/announcement').catch(() => ({ announcement: null })),
    ]);
    setUsers(usersData.users);
    setAnnouncement(annData.announcement || null);
    setAuthenticated(true);
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        await loadDashboard();
      } catch {
        if (active) setAuthenticated(false);
      } finally {
        if (active) setCheckingAuth(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadDashboard]);

  const handleLogin = async (e) => {
    e.preventDefault();
    setLoginError('');
    try {
      await api('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ secret: secretInput.trim() }),
      });
      setSecretInput('');
      await loadDashboard();
    } catch (err) {
      setLoginError(err.message);
    }
  };

  const handleLogout = async () => {
    await api('/api/admin/logout', { method: 'POST' }).catch(() => {});
    setAuthenticated(false);
    setUsers([]);
    setCredentialsBanner(null);
    setAnnouncement(null);
  };

  const handlePublishAnnouncement = async (e) => {
    e.preventDefault();
    setAnnouncementError('');
    try {
      const data = await api('/api/admin/announcement', {
        method: 'POST',
        body: JSON.stringify({ message: announcementInput.trim() }),
      });
      setAnnouncement(data.announcement);
      setAnnouncementInput('');
    } catch (err) {
      setAnnouncementError(err.message);
    }
  };

  const handleRemoveAnnouncement = async () => {
    setAnnouncementError('');
    try {
      await api('/api/admin/announcement', { method: 'DELETE' });
      setAnnouncement(null);
    } catch (err) {
      setAnnouncementError(err.message);
    }
  };

  const handleAddUser = async (e) => {
    e.preventDefault();
    setAddError('');
    try {
      const data = await api('/api/admin/users', {
        method: 'POST',
        body: JSON.stringify({
          displayName: displayName.trim(),
          userId: customUserId.trim() || undefined,
          pin: customPin.trim() || undefined,
        }),
      });
      setDisplayName('');
      setCustomUserId('');
      setCustomPin('');
      setCredentialsBanner({
        heading: `Created ${data.user.displayName} — copy and share these credentials:`,
        ...data.credentials,
      });
      await loadDashboard();
    } catch (err) {
      setAddError(err.message);
    }
  };

  const handleCopyCredentials = async () => {
    if (!credentialsBanner) return;
    const text = `Convo Login\nUser ID: ${credentialsBanner.userId}\nPIN: ${credentialsBanner.pin}`;
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleResetPin = async (u) => {
    const data = await api(`/api/admin/users/${encodeURIComponent(u.userId)}/reset-pin`, {
      method: 'POST',
      body: JSON.stringify({}),
    });
    setCredentialsBanner({
      heading: `New PIN generated for ${u.displayName} (old sessions signed out):`,
      ...data.credentials,
    });
    await loadDashboard();
  };

  const handleToggleActive = async (u) => {
    await api(`/api/admin/users/${encodeURIComponent(u.userId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ isActive: !u.isActive }),
    });
    await loadDashboard();
  };

  const handleDeleteUser = async (u) => {
    if (!confirm(`Delete user ${u.displayName} (${u.userId})? This removes their messages and sessions.`)) {
      return;
    }
    await api(`/api/admin/users/${encodeURIComponent(u.userId)}`, { method: 'DELETE' });
    await loadDashboard();
  };

  if (checkingAuth) {
    return <section className="auth-screen" />;
  }

  if (!authenticated) {
    return (
      <section className="auth-screen">
        <div className="auth-theme-corner">
          <ThemeToggle />
        </div>

        <div className="auth-card">
          <div className="brand" style={{ flexDirection: 'column', justifyContent: 'center', marginBottom: 14, gap: 10 }}>
            <BrandLogo variant="stacked" markSize={46} />
            <span className="brand-role-pill">Admin</span>
          </div>
          <p className="auth-subtitle">
            Enter the administrator key to manage users, User IDs, and PINs.
          </p>

          {loginError ? <div className="alert alert-error">{loginError}</div> : null}

          <form className="auth-form" onSubmit={handleLogin}>
            <div className="field">
              <label htmlFor="admin-secret-input">Admin Key</label>
              <div className="field-shell">
                <input
                  id="admin-secret-input"
                  className="field-shell-input mono"
                  type={showSecret ? 'text' : 'password'}
                  placeholder="Enter admin key"
                  value={secretInput}
                  onChange={(e) => setSecretInput(e.target.value)}
                  required
                  autoFocus
                />
                <button
                  type="button"
                  className="eye-morph-btn"
                  aria-label={showSecret ? 'Hide password' : 'Show password'}
                  aria-pressed={showSecret}
                  onClick={() => setShowSecret((v) => !v)}
                >
                  <EyeMorph slashed={showSecret} />
                </button>
              </div>
            </div>
            <button type="submit" className="btn btn-primary">
              Unlock Console
            </button>
          </form>

          <p className="auth-note">
            <Link href="/">Back to User Login</Link>
          </p>
        </div>
      </section>
    );
  }

  const activeCount = users.filter((u) => u.isActive).length;
  const onlineCount = users.filter((u) => u.online).length;

  return (
    <section className="admin-shell">
      <div className="admin-topbar">
        <div className="brand" style={{ marginBottom: 0, gap: 14 }}>
          <BrandLogo variant="horizontal" markSize={32} wordmarkWidth={92} />
          <div>
            <span className="brand-role-pill" style={{ marginBottom: 4 }}>Admin Console</span>
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
              Add approved users and issue unique User IDs + PINs
            </div>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
          <ThemeToggle />
          <Link href="/" className="btn btn-secondary btn-sm" style={{ textDecoration: 'none' }}>
            Open Chat App
          </Link>
          <button type="button" className="btn btn-secondary btn-sm" onClick={handleLogout}>
            Lock Console
          </button>
        </div>
      </div>

      <div className="stats-grid">
        <div className="stat-card">
          <div className="stat-label">Total Users</div>
          <div className="stat-value">{users.length}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Active Accounts</div>
          <div className="stat-value">{activeCount}</div>
        </div>
        <div className="stat-card">
          <div className="stat-label">Online Now</div>
          <div className="stat-value" style={{ color: 'var(--emerald)' }}>
            {onlineCount}
          </div>
        </div>
      </div>

      <div className="panel">
        <h2>Private Chat Announcement</h2>
        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 12 }}>
          Appears as a pinned banner at the top of everyone&apos;s private (1-on-1) chats until you remove it. Not shown in groups.
        </p>
        {announcementError ? <div className="alert alert-error">{announcementError}</div> : null}

        {announcement ? (
          <div className="credentials-box" style={{ marginBottom: 14 }}>
            <div>
              <strong>Active Announcement</strong>
              <div style={{ marginTop: 4, fontSize: 14 }}>{announcement.message}</div>
            </div>
            <button type="button" className="btn btn-danger btn-sm" onClick={handleRemoveAnnouncement}>
              Remove
            </button>
          </div>
        ) : null}

        <form className="input-group" onSubmit={handlePublishAnnouncement}>
          <input
            className="input"
            type="text"
            placeholder="Type an announcement for all private chats..."
            maxLength={500}
            value={announcementInput}
            onChange={(e) => setAnnouncementInput(e.target.value)}
            required
          />
          <button type="submit" className="btn btn-primary">
            Announce
          </button>
        </form>
      </div>

      <div className="panel">
        <h2>Add Approved User</h2>
        {addError ? <div className="alert alert-error">{addError}</div> : null}

        <form className="form-grid" onSubmit={handleAddUser} autoComplete="off">
          <div className="field">
            <label htmlFor="new-display-name">Display Name *</label>
            <input
              id="new-display-name"
              className="input"
              type="text"
              placeholder="e.g. Alex Rivera"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label htmlFor="new-user-id">Custom User ID (optional)</label>
            <input
              id="new-user-id"
              className="input mono"
              type="text"
              placeholder="Auto: USRXXXX"
              value={customUserId}
              onChange={(e) => setCustomUserId(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="new-pin">PIN / Access Code (optional)</label>
            <input
              id="new-pin"
              className="input mono"
              type="text"
              placeholder="Auto: 6-digit PIN"
              value={customPin}
              onChange={(e) => setCustomPin(e.target.value)}
            />
          </div>
          <button type="submit" className="btn btn-primary">
            Create User &amp; Issue PIN
          </button>
        </form>

        {credentialsBanner ? (
          <div className="credentials-box">
            <div>
              <strong>{credentialsBanner.heading}</strong>
              <div className="cred-values">
                User ID: <span>{credentialsBanner.userId}</span> &nbsp;|&nbsp; PIN:{' '}
                <span>{credentialsBanner.pin}</span>
              </div>
            </div>
            <button type="button" className="btn btn-secondary btn-sm" onClick={handleCopyCredentials}>
              {copied ? 'Copied!' : 'Copy Credentials'}
            </button>
          </div>
        ) : null}
      </div>

      <div className="panel">
        <h2>Approved Users</h2>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>User ID</th>
                <th>Name</th>
                <th>PIN</th>
                <th>Status</th>
                <th>Presence</th>
                <th>Last Seen</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {users.length === 0 ? (
                <tr>
                  <td colSpan={7} style={{ color: 'var(--text-muted)', textAlign: 'center' }}>
                    No users added yet.
                  </td>
                </tr>
              ) : (
                users.map((u) => (
                  <tr key={u.userId}>
                    <td className="mono">{u.userId}</td>
                    <td>{u.displayName}</td>
                    <td className="mono">{u.pin || '—'}</td>
                    <td>
                      <span className={`badge ${u.isActive ? 'badge-active' : 'badge-disabled'}`}>
                        {u.isActive ? 'Active' : 'Disabled'}
                      </span>
                    </td>
                    <td>
                      <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
                        <span className={`status-dot${u.online ? ' online' : ''}`} />
                        {u.online ? 'Online' : 'Offline'}
                      </span>
                    </td>
                    <td style={{ color: 'var(--text-muted)', fontSize: 13 }}>
                      {u.lastSeenAt ? new Date(u.lastSeenAt).toLocaleString() : 'Never'}
                    </td>
                    <td className="actions-cell">
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleResetPin(u)}
                      >
                        Reset PIN
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary btn-sm"
                        onClick={() => handleToggleActive(u)}
                      >
                        {u.isActive ? 'Disable' : 'Enable'}
                      </button>
                      <button
                        type="button"
                        className="btn btn-danger btn-sm"
                        onClick={() => handleDeleteUser(u)}
                      >
                        Delete
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
