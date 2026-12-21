import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';
import { useCallback, useEffect, useState } from 'react';

import Tab from '@mui/material/Tab';
import Tabs from '@mui/material/Tabs';
import Box from '@mui/material/Box';
import Grid from '@mui/material/Grid';
import Card from '@mui/material/Card';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import CardContent from '@mui/material/CardContent';
import LinearProgress from '@mui/material/LinearProgress';

import { paths } from 'src/routes/paths';
import { RouterLink } from 'src/routes/components';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { canAccessFeature, isAdmin, WORKER_FEATURE } from 'src/utils/roles';

import { CONFIG } from 'src/config-global';

import { useAuthContext } from 'src/auth/hooks';

import { Iconify } from 'src/components/iconify';
import { StatCard } from 'src/components/stat-card';
import { StatCardsSkeleton } from 'src/components/list-skeleton';
import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';
import { useStreams, ALL_STREAMS } from 'src/components/stream';

import { AdminInsightsPanel } from './admin-insights';

// ----------------------------------------------------------------------

const metadata = { title: `Overview | Dashboard - ${CONFIG.appName}` };

const formatMoney = (value) =>
  value == null
    ? '—'
    : Number(value).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function StatusLegend({ color, label, value }) {
  return (
    <Stack direction="row" spacing={1} alignItems="center">
      <Box sx={{ width: 10, height: 10, borderRadius: '50%', bgcolor: color }} />
      <Typography variant="body2" sx={{ color: 'text.secondary' }}>
        {label}
      </Typography>
      <Typography variant="subtitle2">{value ?? '—'}</Typography>
    </Stack>
  );
}

export default function OverviewPage() {
  const { user } = useAuthContext();
  const canWorks = isAdmin(user?.role) || canAccessFeature(user, WORKER_FEATURE.WORKS);
  const canSalesReports = isAdmin(user?.role) || canAccessFeature(user, WORKER_FEATURE.SALES_REPORTS);
  const canInventory = isAdmin(user?.role) || canAccessFeature(user, WORKER_FEATURE.INVENTORY);
  const canCustomers = isAdmin(user?.role) || canAccessFeature(user, WORKER_FEATURE.CUSTOMERS);
  const admin = isAdmin(user?.role);
  const [searchParams, setSearchParams] = useSearchParams();
  // Insights tab is admin-only; everyone else always sees the summary.
  const tab = admin && searchParams.get('tab') === 'insights' ? 'insights' : 'summary';
  const handleTabChange = (event, value) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'insights') next.set('tab', 'insights');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };
  const { streams } = useStreams();
  const [stream, setStream] = useState(ALL_STREAMS);
  // No stream-level permissions: everyone sees every stream, so show the selector when there is more than one.
  const showStreamSelector = streams.length > 1;
  const streamParams = stream === ALL_STREAMS ? undefined : { stream };
  const [summary, setSummary] = useState(null);
  const [stats, setStats] = useState(null);
  const [error, setError] = useState('');

  const loadSummary = useCallback(async () => {
    setError('');
    if (!canWorks) {
      setSummary(null);
      setStats(null);
      return;
    }
    try {
      const [sRes, wRes] = await Promise.all([
        axios.get(endpoints.services.dailySummary, { params: streamParams }),
        axios.get(endpoints.services.workStatistics, { params: streamParams }),
      ]);
      setSummary(sRes.data);
      setStats(wRes.data);
    } catch (e) {
      setError(extractErrorMessage(e));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canWorks, stream]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useRealtimeUpdate(loadSummary);

  const overall = stats?.overall;
  const completionRate = Math.min(100, Math.max(0, Number(overall?.completion_rate) || 0));

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="xl">
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 3 }}>
          <Typography variant="h4">Hi, {user?.displayName || 'there'}</Typography>
          <Stack direction="row" spacing={1} alignItems="center">
            {showStreamSelector && (
              <TextField
                select
                label="Stream"
                value={stream}
                onChange={(e) => setStream(e.target.value)}
                sx={{ minWidth: 180 }}
              >
                <MenuItem value={ALL_STREAMS}>All streams</MenuItem>
                {streams.map((st) => (
                  <MenuItem key={st.id} value={st.id}>
                    {st.is_active ? st.name : `${st.name} (inactive)`}
                  </MenuItem>
                ))}
              </TextField>
            )}
            {canWorks && (
              <Button
                component={RouterLink}
                href={paths.dashboard.works}
                variant="contained"
                color="primary"
                startIcon={<Iconify icon="solar:clipboard-list-bold" />}
              >
                Go to works
              </Button>
            )}
          </Stack>
        </Stack>

        {admin && (
          <Tabs value={tab} onChange={handleTabChange} sx={{ mb: 3 }}>
            <Tab value="summary" label="Summary" />
            <Tab value="insights" label="Insights" />
          </Tabs>
        )}

        {tab === 'insights' && <AdminInsightsPanel stream={stream} />}

        {tab === 'summary' && error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {tab === 'summary' && canWorks && !summary && !error && <StatCardsSkeleton />}

        {tab === 'summary' && (
          <Stack spacing={3}>
            {canWorks && summary && (
              <Box
                sx={{
                  display: 'grid',
                  gap: 2,
                  gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: 'repeat(4, 1fr)' },
                }}
              >
                <StatCard
                  icon="solar:clipboard-add-bold-duotone"
                  color="primary"
                  value={summary.new_works_today}
                  label="Today's works"
                  caption={`Completed today: ${summary.total_works_done ?? 0}`}
                />
                <StatCard
                  icon="solar:hourglass-bold-duotone"
                  color="warning"
                  value={summary.incomplete_works}
                  label="Open works"
                  caption="Not yet completed"
                />
                <StatCard
                  icon="solar:wallet-money-bold-duotone"
                  color="success"
                  value={formatMoney(summary.revenue_this_month)}
                  label="Revenue this month"
                  caption={`Today: ${formatMoney(summary.revenue_today)}`}
                />
                <StatCard
                  icon="solar:users-group-rounded-bold-duotone"
                  color="info"
                  value={summary.customers_count}
                  label="Customers today"
                  caption={`Files uploaded: ${summary.files_uploaded_today ?? 0}`}
                />
              </Box>
            )}

            <Grid container spacing={3}>
              {canWorks && (
                <Grid item xs={12} md={7}>
                  <Card sx={{ height: 1 }}>
                    <CardHeader title="Work status" subheader="All works" />
                    <CardContent>
                      <Stack spacing={2}>
                        <LinearProgress
                          variant="determinate"
                          color="success"
                          value={completionRate}
                          sx={{ height: 10, borderRadius: 5, bgcolor: 'warning.lighter' }}
                        />
                        <Stack direction="row" spacing={3} flexWrap="wrap" useFlexGap>
                          <StatusLegend color="success.main" label="Completed" value={overall?.completed_works} />
                          <StatusLegend color="warning.main" label="In progress" value={overall?.pending_works} />
                          <StatusLegend color="text.disabled" label="Total" value={overall?.total_works} />
                        </Stack>
                        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                          {overall ? `${completionRate.toFixed(1)}% completed` : 'Loading…'}
                        </Typography>
                      </Stack>
                    </CardContent>
                  </Card>
                </Grid>
              )}

              <Grid item xs={12} md={canWorks ? 5 : 12}>
                <Card sx={{ height: 1 }}>
                  <CardHeader title="Shortcuts" />
                  <CardContent>
                    <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
                      {canSalesReports && (
                        <Button
                          component={RouterLink}
                          href={paths.dashboard.salesReports}
                          variant="outlined"
                          startIcon={<Iconify icon="solar:chart-2-bold-duotone" />}
                        >
                          Sales reports
                        </Button>
                      )}
                      {canInventory && (
                        <Button
                          component={RouterLink}
                          href={paths.dashboard.materials}
                          variant="outlined"
                          startIcon={<Iconify icon="solar:box-bold-duotone" />}
                        >
                          Materials
                        </Button>
                      )}
                      {canCustomers && (
                        <Button
                          component={RouterLink}
                          href={paths.dashboard.customerContacts}
                          variant="outlined"
                          startIcon={<Iconify icon="solar:users-group-rounded-bold-duotone" />}
                        >
                          Customer contacts
                        </Button>
                      )}
                      {!canWorks && !canSalesReports && !canInventory && !canCustomers && (
                        <Typography variant="body2" color="text.secondary">
                          No role modules assigned yet. Ask an admin to assign at least one role.
                        </Typography>
                      )}
                      {canWorks && !canSalesReports && !canInventory && !canCustomers && (
                        <Typography variant="body2" color="text.secondary">
                          Create works and record payments from the menu.
                        </Typography>
                      )}
                    </Stack>
                  </CardContent>
                </Card>
              </Grid>
            </Grid>
          </Stack>
        )}
      </Container>
    </>
  );
}
