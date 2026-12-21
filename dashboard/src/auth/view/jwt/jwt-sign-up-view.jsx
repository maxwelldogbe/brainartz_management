import { z as zod } from 'zod';
import { useForm } from 'react-hook-form';
import { useMemo, useState, useEffect } from 'react';
import { zodResolver } from '@hookform/resolvers/zod';

import Box from '@mui/material/Box';
import Link from '@mui/material/Link';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Skeleton from '@mui/material/Skeleton';
import IconButton from '@mui/material/IconButton';
import LoadingButton from '@mui/lab/LoadingButton';
import InputAdornment from '@mui/material/InputAdornment';

import { paths } from 'src/routes/paths';
import { RouterLink } from 'src/routes/components';
import { useParams, useRouter, useSearchParams } from 'src/routes/hooks';

import { useBoolean } from 'src/hooks/use-boolean';

import { fDateTime } from 'src/utils/format-time';

import { Iconify } from 'src/components/iconify';
import { Form, Field } from 'src/components/hook-form';

import { useAuthContext } from '../../hooks';
import { FormHead } from '../../components/form-head';
import { signUp, checkInvitation } from '../../context/jwt';

// ----------------------------------------------------------------------
// Invite-only registration: an admin sends an SMS link to /portal/register/<token>.
// The invite is checked as soon as the page opens, so an expired or used link is
// explained before the worker fills anything in. Email is required because it is
// what the worker signs in with; when the admin put an email on the invite it is
// shown and fixed.

const SignUpSchema = zod
  .object({
    firstName: zod.string().trim().min(1, { message: 'First name is required' }),
    lastName: zod.string().trim().optional(),
    username: zod.string().trim().min(1, { message: 'Username is required' }),
    email: zod.string().trim().min(1, { message: 'Email is required' }).email({ message: 'Enter a valid email address' }),
    password: zod.string().min(8, { message: 'Password must be at least 8 characters' }),
    confirmPassword: zod.string().min(1, { message: 'Confirm your password' }),
  })
  .refine((data) => data.password === data.confirmPassword, {
    message: 'Passwords do not match',
    path: ['confirmPassword'],
  });

// Server field name -> form field name.
const SERVER_FIELDS = {
  first_name: 'firstName',
  last_name: 'lastName',
  username: 'username',
  email: 'email',
  password: 'password',
  re_password: 'confirmPassword',
};

export function JwtSignUpView() {
  const params = useParams();
  const searchParams = useSearchParams();
  const router = useRouter();
  const { checkUserSession } = useAuthContext();
  const password = useBoolean();

  const invitationToken = useMemo(
    () => (params?.token || searchParams.get('token') || '').trim(),
    [params?.token, searchParams]
  );

  // { status: 'checking' | 'valid' | 'invalid', invite?, message? }
  const [check, setCheck] = useState({ status: 'checking' });
  const [errorMsg, setErrorMsg] = useState('');

  const methods = useForm({
    resolver: zodResolver(SignUpSchema),
    defaultValues: { firstName: '', lastName: '', username: '', email: '', password: '', confirmPassword: '' },
  });

  const {
    setValue,
    setError,
    handleSubmit,
    formState: { isSubmitting },
  } = methods;

  useEffect(() => {
    if (!invitationToken) {
      setCheck({
        status: 'invalid',
        message: 'This page needs the registration link from your invitation SMS. Open that link to continue.',
      });
      return undefined;
    }
    let cancelled = false;
    setCheck({ status: 'checking' });
    checkInvitation(invitationToken)
      .then((invite) => {
        if (cancelled) return;
        if (invite?.email) setValue('email', invite.email);
        setCheck({ status: 'valid', invite });
      })
      .catch((error) => {
        if (!cancelled) setCheck({ status: 'invalid', message: error.message });
      });
    return () => {
      cancelled = true;
    };
  }, [invitationToken, setValue]);

  const emailFixed = Boolean(check.invite?.email);

  const onSubmit = handleSubmit(async (data) => {
    setErrorMsg('');
    try {
      await signUp({
        invitationToken,
        firstName: data.firstName.trim(),
        lastName: (data.lastName || '').trim(),
        username: data.username.trim(),
        email: data.email.trim(),
        password: data.password,
        confirmPassword: data.confirmPassword,
      });
      await checkUserSession?.();
      router.refresh();
    } catch (error) {
      const fields = error?.fields || {};
      const shown = Object.entries(fields).filter(([key]) => SERVER_FIELDS[key]);
      shown.forEach(([key, message]) => setError(SERVER_FIELDS[key], { type: 'server', message }));
      if (!shown.length) {
        setErrorMsg(error?.message || 'Unable to complete registration');
      }
    }
  });

  const signInLink = (
    <Link component={RouterLink} href={paths.auth.jwt.signIn} variant="subtitle2">
      Sign in
    </Link>
  );

  const head = (
    <FormHead
      title="Join the team"
      description={<>Set up your account to start recording work. Already have one? {signInLink}</>}
      sx={{ textAlign: { xs: 'center', md: 'left' } }}
    />
  );

  if (check.status === 'checking') {
    return (
      <>
        {head}
        <Stack spacing={3}>
          {[...Array(5)].map((_, index) => (
            <Skeleton key={index} variant="rounded" height={48} />
          ))}
        </Stack>
      </>
    );
  }

  if (check.status === 'invalid') {
    return (
      <>
        {head}
        <Alert severity="warning" sx={{ mb: 3 }}>
          {check.message}
        </Alert>
        <Button component={RouterLink} href={paths.auth.jwt.signIn} fullWidth size="large" variant="outlined">
          Go to sign in
        </Button>
      </>
    );
  }

  const passwordAdornment = {
    endAdornment: (
      <InputAdornment position="end">
        <IconButton onClick={password.onToggle} edge="end" aria-label={password.value ? 'Hide password' : 'Show password'}>
          <Iconify icon={password.value ? 'solar:eye-bold' : 'solar:eye-closed-bold'} />
        </IconButton>
      </InputAdornment>
    ),
  };

  return (
    <>
      {head}

      <Alert severity="info" sx={{ mb: 3 }}>
        Invitation for phone {check.invite?.phone || 'on file'}
        {check.invite?.expires_at ? `, valid until ${fDateTime(check.invite.expires_at)}` : ''}.
      </Alert>

      {!!errorMsg && (
        <Alert severity="error" sx={{ mb: 3 }}>
          {errorMsg}
        </Alert>
      )}

      <Form methods={methods} onSubmit={onSubmit}>
        <Box gap={3} display="flex" flexDirection="column">
          <Box gap={2} display="flex" flexDirection={{ xs: 'column', sm: 'row' }}>
            <Field.Text name="firstName" label="First name" autoComplete="given-name" InputLabelProps={{ shrink: true }} />
            <Field.Text name="lastName" label="Last name (optional)" autoComplete="family-name" InputLabelProps={{ shrink: true }} />
          </Box>

          <Field.Text name="username" label="Username" autoComplete="username" InputLabelProps={{ shrink: true }} />

          <Field.Text
            name="email"
            label="Email address"
            type="email"
            autoComplete="email"
            disabled={emailFixed}
            helperText={emailFixed ? 'Set by your administrator.' : 'You will sign in with this email.'}
            InputLabelProps={{ shrink: true }}
          />

          <Field.Text
            name="password"
            label="Password"
            placeholder="8+ characters"
            type={password.value ? 'text' : 'password'}
            autoComplete="new-password"
            InputLabelProps={{ shrink: true }}
            InputProps={passwordAdornment}
          />

          <Field.Text
            name="confirmPassword"
            label="Confirm password"
            placeholder="Re-enter password"
            type={password.value ? 'text' : 'password'}
            autoComplete="new-password"
            InputLabelProps={{ shrink: true }}
          />

          <LoadingButton
            fullWidth
            color="inherit"
            size="large"
            type="submit"
            variant="contained"
            loading={isSubmitting}
            loadingIndicator="Creating account..."
          >
            Create account
          </LoadingButton>
        </Box>
      </Form>
    </>
  );
}
