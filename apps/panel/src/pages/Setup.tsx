import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { IconLock, IconMail, IconUser } from '../components/icons';
import { AuthInput, AuthShell } from './Login';

// First-run setup: creates the initial admin account. Only shown while the
// users table is empty; afterwards the panel is login-only.
export default function Setup() {
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const { refresh } = useAuth();
  const nav = useNavigate();

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      await api.post('/api/v1/auth/register', { email, username, display_name: displayName, password });
      await refresh();
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Setup failed');
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title="Initial setup"
      subtitle="Create the administrator account for this NexMCPanel install"
      footer={<>This screen only appears on a fresh install. Afterwards the panel is sign-in only.</>}
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label="Email">
          <AuthInput icon={<IconMail width={16} height={16} />} type="email" placeholder="admin@example.com"
            value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus autoComplete="email" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Username">
            <AuthInput icon={<IconUser width={16} height={16} />} placeholder="admin"
              value={username} onChange={(e) => setUsername(e.target.value)} required autoComplete="username" />
          </Field>
          <Field label="Display name" hint="Optional">
            <Input placeholder="Administrator" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </Field>
        </div>
        <Field label="Password">
          <AuthInput icon={<IconLock width={16} height={16} />} type="password" placeholder="Min. 8 characters"
            value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5 text-[15px]">
          {busy ? 'Creating admin…' : 'Create admin account'}
        </Button>
      </form>
    </AuthShell>
  );
}
