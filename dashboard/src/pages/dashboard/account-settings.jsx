import { useRef, useState, useEffect } from 'react';
import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';

import Tab from '@mui/material/Tab';
import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Tabs from '@mui/material/Tabs';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Avatar from '@mui/material/Avatar';
import Button from '@mui/material/Button';
import Divider from '@mui/material/Divider';
import Container from '@mui/material/Container';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import IconButton from '@mui/material/IconButton';
import LoadingButton from '@mui/lab/LoadingButton';
import InputAdornment from '@mui/material/InputAdornment';

import axios, { endpoints } from 'src/utils/axios';
import { fDate, fDateTime } from 'src/utils/format-time';
import { extractErrorMessage } from 'src/utils/extract-error-message';

import { CONFIG } from 'src/config-global';

import { useToast } from 'src/components/toast';
import { Iconify } from 'src/components/iconify';

import { useAuthContext } from 'src/auth/hooks';

// ----------------------------------------------------------------------
// Account settings: the signed-in user's account information, their profile
// (name, phone, bio, photo) and password change. Tabs are addressable with
// ?tab=overview|profile|password so other screens can link straight to one.

const metadata = { title: `Account settings | Dashboard - ${CONFIG.appName}` };

const TABS = [
  { value: 'overview', label: 'Overview', icon: 'solar:user-id-bold-duotone' },
  { value: 'profile', label: 'Profile', icon: 'solar:pen-bold-duotone' },
  { value: 'password', label: 'Password', icon: 'solar:lock-password-bold-duotone' },
];

// Mirror the backend's User.WORKER_ROLE_CHOICES and feature permissions.
const ROLE_LABELS = {
  generalist: 'Generalist',
  operations: 'Operations (Works)',
  cashier: 'Cashier (Payments)',
  sales: 'Sales Reporting',
  inventory: 'Inventory',
  customer: 'Customer Relations',
};

const FEATURE_LABELS = {
  works: 'Works',
  payments: 'Payments',
  sales_reports: 'Sales reports',
  inventory: 'Inventory',
  customers: 'Customers',
  administration: 'Administration',
};

const MAX_AVATAR_MB = 3;

export default function AccountSettingsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requested = searchParams.get('tab');
  const tab = TABS.some((t) => t.value === requested) ? requested : 'overview';

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="md">
        <Stack spacing={3}>
          <Box>
            <Typography variant="h4" sx={{ mb: 0.5 }}>
              Account settings
            </Typography>
            <Typography variant="body2" sx={{ color: 'text.secondary' }}>
              Your account information, profile and password.
            </Typography>
          </Box>

          <Tabs
            value={tab}
            onChange={(_, next) => setSearchParams(next === 'overview' ? {} : { tab: next }, { replace: true })}
            variant="scrollable"
            allowScrollButtonsMobile
          >
            {TABS.map((t) => (
              <Tab key={t.value} value={t.value} label={t.label} iconPosition="start" icon={<Iconify icon={t.icon} width={20} />} />
            ))}
          </Tabs>

          {tab === 'overview' && <OverviewTab onEdit={() => setSearchParams({ tab: 'profile' }, { replace: true })} />}
          {tab === 'profile' && <ProfileTab />}
          {tab === 'password' && <PasswordTab />}
        </Stack>
      </Container>
    </>
  );
}

// ----------------------------------------------------------------------

function accountType(user) {
  if (user?.is_admin) return 'Administrator';
  if (user?.is_worker) return 'Worker';
  return 'User';
}

function roleList(user) {
  const roles = user?.worker_roles?.length ? user.worker_roles : [user?.worker_role].filter(Boolean);
  return roles.map((role) => ROLE_LABELS[role] || role);
}

function InfoRow({ label, children }) {
  return (
    <Stack
      direction={{ xs: 'column', sm: 'row' }}
      spacing={{ xs: 0.5, sm: 2 }}
      sx={{ py: 1.5 }}
    >
      <Typography variant="body2" sx={{ color: 'text.secondary', width: { sm: 180 }, flexShrink: 0 }}>
        {label}
      </Typography>
      <Box sx={{ typography: 'body2', minWidth: 0, wordBreak: 'break-word' }}>{children}</Box>
    </Stack>
  );
}

function OverviewTab({ onEdit }) {
  const { user } = useAuthContext();
  const fullName = [user?.first_name, user?.last_name].filter(Boolean).join(' ');
  const roles = user?.is_worker && !user?.is_admin ? roleList(user) : [];
  const features = Array.isArray(user?.worker_permissions) ? user.worker_permissions : [];

  return (
    <Card sx={{ p: 3 }}>
      <Stack direction="row" spacing={2} alignItems="center" sx={{ mb: 2 }}>
        <Avatar src={user?.photoURL || ''} sx={{ width: 64, height: 64 }}>
          {user?.displayName?.charAt(0)?.toUpperCase()}
        </Avatar>
        <Box sx={{ flexGrow: 1, minWidth: 0 }}>
          <Typography variant="subtitle1" noWrap>{user?.displayName}</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }} noWrap>{user?.email}</Typography>
        </Box>
        <Button variant="outlined" size="small" onClick={onEdit} startIcon={<Iconify icon="solar:pen-bold" />}>
          Edit profile
        </Button>
      </Stack>

      <Divider />

      <InfoRow label="Full name">{fullName || '—'}</InfoRow>
      <InfoRow label="Username">{user?.username || '—'}</InfoRow>
      <InfoRow label="Email">{user?.email || '—'}</InfoRow>
      <InfoRow label="Phone">{user?.phoneNumber || '—'}</InfoRow>
      <InfoRow label="Bio">{user?.profile?.bio || '—'}</InfoRow>

      <Divider />

      <InfoRow label="Account type">{accountType(user)}</InfoRow>
      {roles.length > 0 && (
        <InfoRow label={roles.length > 1 ? 'Roles' : 'Role'}>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {roles.map((role) => <Chip key={role} size="small" variant="soft" label={role} />)}
          </Stack>
        </InfoRow>
      )}
      <InfoRow label="Access">
        {features.length ? (
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            {features.map((f) => <Chip key={f} size="small" variant="outlined" label={FEATURE_LABELS[f] || f} />)}
          </Stack>
        ) : 'No features assigned'}
      </InfoRow>
      <InfoRow label="Status">
        <Chip size="small" variant="soft" color={user?.is_active === false ? 'error' : 'success'} label={user?.is_active === false ? 'Inactive' : 'Active'} />
      </InfoRow>

      <Divider />

      <InfoRow label="Member since">{fDate(user?.date_joined) || '—'}</InfoRow>
      <InfoRow label="Last sign-in">{fDateTime(user?.last_login) || '—'}</InfoRow>

      {!user?.is_admin && (
        <Typography variant="caption" sx={{ color: 'text.secondary', display: 'block', mt: 1 }}>
          Your email, roles and access are managed by an administrator.
        </Typography>
      )}
    </Card>
  );
}

// ----------------------------------------------------------------------

function ProfileTab() {
  const toast = useToast();
  const { user, checkUserSession } = useAuthContext();
  const fileInput = useRef(null);
  const [form, setForm] = useState({ first_name: '', last_name: '', phone: '', bio: '' });
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    let mounted = true;
    axios
      .get(endpoints.auth.profile)
      .then((res) => {
        if (!mounted) return;
        setForm({
          first_name: user?.first_name || '',
          last_name: user?.last_name || '',
          phone: res.data?.phone || '',
          bio: res.data?.bio || '',
        });
      })
      .catch((e) => mounted && setError(extractErrorMessage(e)))
      .finally(() => mounted && setLoaded(true));
    return () => {
      mounted = false;
    };
    // Load once when the tab opens; later session refreshes must not wipe edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const update = (field) => (event) => {
    setForm((previous) => ({ ...previous, [field]: event.target.value }));
    setError('');
  };

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await axios.patch(endpoints.auth.me, {
        first_name: form.first_name.trim(),
        last_name: form.last_name.trim(),
      });
      await axios.patch(endpoints.auth.profile, { phone: form.phone.trim(), bio: form.bio });
      await checkUserSession?.();
      toast.success('Profile updated');
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const uploadPhoto = async (event) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setError('Choose an image file.');
      return;
    }
    if (file.size > MAX_AVATAR_MB * 1024 * 1024) {
      setError(`The photo must be smaller than ${MAX_AVATAR_MB} MB.`);
      return;
    }
    setPhotoBusy(true);
    setError('');
    try {
      const body = new FormData();
      body.append('avatar', file);
      await axios.patch(endpoints.auth.profile, body);
      await checkUserSession?.();
      toast.success('Photo updated');
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setPhotoBusy(false);
    }
  };

  const removePhoto = async () => {
    setPhotoBusy(true);
    setError('');
    try {
      await axios.patch(endpoints.auth.profile, { avatar: null });
      await checkUserSession?.();
      toast.success('Photo removed');
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setPhotoBusy(false);
    }
  };

  return (
    <Card sx={{ p: 3 }}>
      <Stack spacing={3}>
        <Stack direction="row" spacing={2} alignItems="center">
          <Avatar src={user?.photoURL || ''} sx={{ width: 64, height: 64 }}>
            {user?.displayName?.charAt(0)?.toUpperCase()}
          </Avatar>
          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <input ref={fileInput} type="file" accept="image/*" hidden onChange={uploadPhoto} />
            <LoadingButton size="small" variant="outlined" loading={photoBusy} onClick={() => fileInput.current?.click()}>
              {user?.photoURL ? 'Change photo' : 'Upload photo'}
            </LoadingButton>
            {user?.photoURL && (
              <Button size="small" color="error" disabled={photoBusy} onClick={removePhoto}>
                Remove
              </Button>
            )}
          </Stack>
        </Stack>

        {!!error && <Alert severity="error">{error}</Alert>}

        <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
          <TextField label="First name" required fullWidth value={form.first_name} onChange={update('first_name')} disabled={!loaded} />
          <TextField label="Last name" fullWidth value={form.last_name} onChange={update('last_name')} disabled={!loaded} />
        </Stack>
        <TextField label="Email" fullWidth value={user?.email || ''} disabled helperText="Contact an administrator to change your email." />
        <TextField label="Phone number" fullWidth value={form.phone} onChange={update('phone')} disabled={!loaded} />
        <TextField label="Bio" fullWidth multiline minRows={3} value={form.bio} onChange={update('bio')} disabled={!loaded} />

        <Box display="flex" justifyContent="flex-end">
          <LoadingButton
            variant="contained"
            loading={saving}
            disabled={!loaded || !form.first_name.trim()}
            onClick={save}
          >
            Save changes
          </LoadingButton>
        </Box>
      </Stack>
    </Card>
  );
}

// ----------------------------------------------------------------------

const EMPTY_PASSWORDS = { old_password: '', new_password: '', confirm_password: '' };

function PasswordField({ label, value, onChange, helperText, error, autoComplete }) {
  const [show, setShow] = useState(false);
  return (
    <TextField
      label={label}
      type={show ? 'text' : 'password'}
      fullWidth
      value={value}
      onChange={onChange}
      error={error}
      helperText={helperText}
      autoComplete={autoComplete}
      InputProps={{
        endAdornment: (
          <InputAdornment position="end">
            <IconButton edge="end" onClick={() => setShow((s) => !s)} aria-label={show ? 'Hide password' : 'Show password'}>
              <Iconify icon={show ? 'solar:eye-bold' : 'solar:eye-closed-bold'} />
            </IconButton>
          </InputAdornment>
        ),
      }}
    />
  );
}

function PasswordTab() {
  const toast = useToast();
  const [form, setForm] = useState(EMPTY_PASSWORDS);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const update = (field) => (event) => {
    setForm((previous) => ({ ...previous, [field]: event.target.value }));
    setError('');
  };

  const tooShort = form.new_password.length > 0 && form.new_password.length < 8;
  const mismatch = form.confirm_password.length > 0 && form.confirm_password !== form.new_password;
  const canSubmit = form.old_password && form.new_password.length >= 8 && form.confirm_password === form.new_password;

  const submit = async (event) => {
    event.preventDefault();
    if (!canSubmit) return;
    setSaving(true);
    setError('');
    try {
      await axios.post(endpoints.auth.changePassword, form);
      setForm(EMPTY_PASSWORDS);
      toast.success('Password changed. Use the new password next time you sign in.');
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card sx={{ p: 3 }}>
      <Stack component="form" spacing={3} onSubmit={submit}>
        <Typography variant="body2" sx={{ color: 'text.secondary' }}>
          Enter your current password, then choose a new one of at least 8 characters.
        </Typography>

        {!!error && <Alert severity="error">{error}</Alert>}

        <PasswordField label="Current password" value={form.old_password} onChange={update('old_password')} autoComplete="current-password" />
        <PasswordField
          label="New password"
          value={form.new_password}
          onChange={update('new_password')}
          error={tooShort}
          helperText={tooShort ? 'At least 8 characters.' : ' '}
          autoComplete="new-password"
        />
        <PasswordField
          label="Confirm new password"
          value={form.confirm_password}
          onChange={update('confirm_password')}
          error={mismatch}
          helperText={mismatch ? 'Passwords do not match.' : ' '}
          autoComplete="new-password"
        />

        <Box display="flex" justifyContent="flex-end">
          <LoadingButton type="submit" variant="contained" loading={saving} disabled={!canSubmit}>
            Change password
          </LoadingButton>
        </Box>
      </Stack>
    </Card>
  );
}
