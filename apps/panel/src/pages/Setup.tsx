import { FormEvent, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { api } from '../api/client';
import { useAuth } from '../auth/AuthContext';
import { Button, ErrorBox, Field, Input } from '../components/ui';
import { IconLock, IconUser } from '../components/icons';
import { AuthInput, AuthShell } from './Login';

// First-run setup: creates the initial admin account. Only shown while the
// users table is empty; afterwards the panel is login-only.
export default function Setup() {
  const { t } = useTranslation();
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
      await api.post('/api/v1/auth/register', { username, display_name: displayName, password });
      await refresh();
      nav('/', { replace: true });
    } catch (err) {
      setError(err instanceof Error ? err.message : t('auth.setupFailed'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <AuthShell
      title={t('auth.setupTitle')}
      subtitle={t('auth.setupSubtitle')}
      footer={t('auth.setupFooter')}
    >
      {error && <div className="mb-4"><ErrorBox message={error} /></div>}
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('auth.username')}>
          <AuthInput icon={<IconUser width={16} height={16} />} placeholder="admin"
            value={username} onChange={(e) => setUsername(e.target.value)} required autoFocus autoComplete="username" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={t('auth.displayName')} hint={t('common.optional')}>
            <Input placeholder="Administrator" value={displayName} onChange={(e) => setDisplayName(e.target.value)} />
          </Field>
        </div>
        <Field label={t('auth.password')} hint={t('auth.passwordHint')}>
          <AuthInput icon={<IconLock width={16} height={16} />} type="password" placeholder={t('auth.minChars')}
            value={password} onChange={(e) => setPassword(e.target.value)} required minLength={8} autoComplete="new-password" />
        </Field>
        <Button type="submit" variant="primary" disabled={busy} className="w-full !py-2.5 text-[15px]">
          {busy ? t('auth.creatingAdmin') : t('auth.createAdmin')}
        </Button>
      </form>
    </AuthShell>
  );
}
