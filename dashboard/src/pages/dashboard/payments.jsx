import { useState, useEffect, useMemo } from 'react';
import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';

import Tab from '@mui/material/Tab';
import Box from '@mui/material/Box';
import Tabs from '@mui/material/Tabs';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Tooltip from '@mui/material/Tooltip';
import MenuItem from '@mui/material/MenuItem';
import Container from '@mui/material/Container';
import Checkbox from '@mui/material/Checkbox';
import TextField from '@mui/material/TextField';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControlLabel from '@mui/material/FormControlLabel';

import axios, { endpoints } from 'src/utils/axios';

import { isAdmin } from 'src/utils/roles';

import { CONFIG } from 'src/config-global';

import { useAuthContext } from 'src/auth/hooks';

import { Iconify } from 'src/components/iconify';
import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';

import { useToast } from 'src/components/toast';
import { EmptyState } from 'src/components/empty-state';
import { RowActions } from 'src/components/row-actions';
import { StatusChip } from 'src/components/status-chip';
import { CardRowsSkeleton } from 'src/components/list-skeleton';
import { inStream, tabStreams, StreamChip, StreamTabs, useStreams, ALL_STREAMS } from 'src/components/stream';

import { CreditOwedTab } from './payments-credit-owed';

const metadata = { title: `Payments | Dashboard - ${CONFIG.appName}` };

const defaultFormState = {
  work: '',
  amount: '',
  method: 'cash',
  tracking_number: '',
  note: '',
  // Set when the form is opened from "Credit owed" -> "Receive payment".
  creditWork: null,
  auto_clear: true,
};

const defaultFilters = {
  query: '',
  method: 'all',
  dateFrom: '',
  dateTo: '',
};

const PAYMENT_METHODS = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Bank transfer' },
];

const extractErrorMessage = (error) => {
  if (typeof error === 'string') return error;
  if (error?.detail) return error.detail;
  if (error?.non_field_errors?.length) return error.non_field_errors[0];
  if (error && typeof error === 'object') {
    const firstFieldErrors = Object.values(error).find((value) => Array.isArray(value) && value.length);
    if (firstFieldErrors) return firstFieldErrors[0];
  }
  return 'Request failed';
};

const METHOD_LABEL = Object.fromEntries(PAYMENT_METHODS.map((m) => [m.value, m.label]));

const formatCurrency = (value) =>
  Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function Page() {
  const toast = useToast();
  const { user } = useAuthContext();
  const admin = isAdmin(user?.role);
  const [searchParams, setSearchParams] = useSearchParams();
  const tab = searchParams.get('tab') === 'credit' ? 'credit' : 'all';
  const [creditRefreshKey, setCreditRefreshKey] = useState(0);

  const handleTabChange = (event, value) => {
    const next = new URLSearchParams(searchParams);
    if (value === 'credit') next.set('tab', 'credit');
    else next.delete('tab');
    setSearchParams(next, { replace: true });
  };

  const [payments, setPayments] = useState([]);
  const [unpaidWorks, setUnpaidWorks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [openCreate, setOpenCreate] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [formState, setFormState] = useState(defaultFormState);
  const [filters, setFilters] = useState(defaultFilters);
  const { streams } = useStreams();
  const [stream, setStream] = useState(ALL_STREAMS);
  const streamTabs = useMemo(() => tabStreams(streams, payments.map((p) => p.stream)), [streams, payments]);

  const sortedPayments = useMemo(
    () => [...payments].sort((a, b) => new Date(b.paid_at).getTime() - new Date(a.paid_at).getTime()),
    [payments]
  );

  const filteredPayments = useMemo(() => {
    const query = filters.query.trim().toLowerCase();

    return sortedPayments.filter((payment) => {
      const methodMatch = filters.method === 'all' || payment.method === filters.method;
      const streamMatch = inStream(stream, payment.stream);

      const paidDate = String(payment.paid_at || '').slice(0, 10);
      const fromMatch = !filters.dateFrom || paidDate >= filters.dateFrom;
      const toMatch = !filters.dateTo || paidDate <= filters.dateTo;

      const queryMatch =
        !query ||
        String(payment.work_title || '').toLowerCase().includes(query) ||
        String(payment.note || '').toLowerCase().includes(query) ||
        String(payment.tracking_number || '').toLowerCase().includes(query) ||
        String(payment.processed_by || '').toLowerCase().includes(query);

      return streamMatch && methodMatch && fromMatch && toMatch && queryMatch;
    });
  }, [sortedPayments, filters, stream]);

  const loadInitialData = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const [paymentsRes, unpaidWorksRes] = await Promise.all([
        axios.get(endpoints.services.payments),
        axios.get(endpoints.services.paymentsPayableWorks),
      ]);
      setPayments(Array.isArray(paymentsRes.data) ? paymentsRes.data : []);
      setUnpaidWorks(Array.isArray(unpaidWorksRes.data) ? unpaidWorksRes.data : []);
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  useRealtimeUpdate(loadInitialData, ['work', 'payment']);

  const handleOpenCreate = () => {
    setFormState(defaultFormState);
    setErrorMsg('');
    setOpenCreate(true);
  };

  // Opens the same payment form, prefilled with the credit work and its balance.
  const handleReceiveCreditPayment = (row) => {
    setFormState({
      ...defaultFormState,
      work: row.id,
      amount: String(row.balance ?? ''),
      creditWork: row,
    });
    setErrorMsg('');
    setOpenCreate(true);
  };

  const handleCloseCreate = () => {
    setOpenCreate(false);
  };

  const handleFormChange = (field, value) => {
    setFormState((prev) => ({ ...prev, [field]: value }));
  };

  const handleFilterChange = (field, value) => {
    setFilters((prev) => ({ ...prev, [field]: value }));
  };

  const handleClearFilters = () => {
    setFilters(defaultFilters);
  };

  const handleCreatePayment = async () => {
    setSaving(true);
    setErrorMsg('');
    try {
      const payload = {
        work: Number(formState.work),
        amount: Number(formState.amount),
        method: formState.method,
        tracking_number: formState.tracking_number || '',
        note: formState.note || '',
        // Server clears the credit only if this payment covers the full balance.
        ...(formState.creditWork ? { auto_clear_credit: !!formState.auto_clear } : {}),
      };

      // paid_at is set by the server to now, so the sales report counts this
      // payment on the day it is received, not the day the work was created.
      await axios.post(endpoints.services.payments, payload);
      const coversBalance =
        formState.creditWork && Number(formState.amount) >= Number(formState.creditWork.balance) - 0.005;
      toast.success(
        formState.creditWork && formState.auto_clear && coversBalance
          ? 'Payment received and credit cleared'
          : 'Payment recorded'
      );
      setOpenCreate(false);
      setCreditRefreshKey((k) => k + 1);
      await loadInitialData();
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    } finally {
      setSaving(false);
    }
  };

  const handleDeletePayment = async (paymentId) => {
    setErrorMsg('');
    try {
      await axios.delete(`${endpoints.services.payments}${paymentId}/`);
      toast.success('Payment deleted');
      await loadInitialData();
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    }
  };

  return (
    <>
      <Helmet>
        <title> {metadata.title}</title>
      </Helmet>

      <Container maxWidth={false}>
        <Stack spacing={3}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} justifyContent="space-between">
            <Box>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                Payments
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                Record and track payments across works.
              </Typography>
            </Box>

            <Stack direction="row" spacing={1} alignItems="center">
              <Tooltip title="Refresh">
                <IconButton onClick={loadInitialData} aria-label="Refresh">
                  <Iconify icon="solar:restart-bold-duotone" />
                </IconButton>
              </Tooltip>
              <Button
                startIcon={<Iconify icon="mingcute:add-line" />}
                variant="contained"
                color="primary"
                onClick={handleOpenCreate}
              >
                Record payment
              </Button>
            </Stack>
          </Stack>

          <Tabs value={tab} onChange={handleTabChange}>
            <Tab value="all" label="All payments" />
            <Tab value="credit" label="Credit owed" />
          </Tabs>

          {tab === 'credit' && (
            <CreditOwedTab
              admin={admin}
              refreshKey={creditRefreshKey}
              onReceivePayment={handleReceiveCreditPayment}
            />
          )}

          {tab === 'all' && (
          <>
          <StreamTabs streams={streamTabs} value={stream} onChange={setStream} />

          <Stack direction="row" spacing={1}>
            <Chip size="small" variant="soft" label={`Showing: ${filteredPayments.length}`} />
            <Chip size="small" variant="soft" color="primary" label={`Total records: ${payments.length}`} />
            <Chip size="small" variant="soft" color="warning" label={`Unpaid works: ${unpaidWorks.length}`} />
          </Stack>

          <Card sx={{ p: 2 }}>
            <Stack
              direction={{ xs: 'column', md: 'row' }}
              spacing={1.5}
              alignItems={{ xs: 'stretch', md: 'center' }}
            >
              <TextField
                label="Search payment"
                placeholder="Work title, note, tracking #, staff"
                value={filters.query}
                onChange={(event) => handleFilterChange('query', event.target.value)}
                fullWidth
              />
              <TextField
                select
                label="Method"
                value={filters.method}
                onChange={(event) => handleFilterChange('method', event.target.value)}
                sx={{ minWidth: { xs: '100%', md: 180 } }}
              >
                <MenuItem value="all">All methods</MenuItem>
                {PAYMENT_METHODS.map((method) => (
                  <MenuItem key={method.value} value={method.value}>
                    {method.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="From"
                type="date"
                value={filters.dateFrom}
                onChange={(event) => handleFilterChange('dateFrom', event.target.value)}
                InputLabelProps={{ shrink: true }}
              />
              <TextField
                label="To"
                type="date"
                value={filters.dateTo}
                onChange={(event) => handleFilterChange('dateTo', event.target.value)}
                InputLabelProps={{ shrink: true }}
              />
              <Button variant="text" onClick={handleClearFilters} sx={{ flexShrink: 0 }}>
                Clear filters
              </Button>
            </Stack>
          </Card>

          {!!errorMsg && <Alert severity="error">{errorMsg}</Alert>}

          {loading && payments.length === 0 && <CardRowsSkeleton />}

          {!loading && filteredPayments.length === 0 && (
            <Card>
              <EmptyState
                icon="solar:wallet-money-bold-duotone"
                title={payments.length ? 'No payments match these filters' : 'No payments yet'}
                description={
                  payments.length
                    ? 'Try clearing the filters.'
                    : 'Record a payment when a customer pays for a work.'
                }
                action={
                  payments.length ? (
                    <Button variant="outlined" onClick={handleClearFilters}>
                      Clear filters
                    </Button>
                  ) : (
                    <Button
                      variant="contained"
                      color="primary"
                      startIcon={<Iconify icon="mingcute:add-line" />}
                      onClick={handleOpenCreate}
                    >
                      Record payment
                    </Button>
                  )
                }
              />
            </Card>
          )}

          {filteredPayments.length > 0 && (
            <Stack spacing={1.5}>
              {filteredPayments.map((payment) => (
                <Card key={payment.id} sx={{ px: { xs: 2, md: 2.5 }, py: 1.5 }}>
                  <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1, md: 2 }} alignItems={{ md: 'center' }}>
                    <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
                      <Typography variant="subtitle2" noWrap>
                        {payment.work_title || `Work #${payment.work}`}
                      </Typography>
                      <Typography variant="caption" component="div" sx={{ color: 'text.disabled' }} noWrap>
                        {new Date(payment.paid_at).toLocaleString()}
                        {payment.processed_by ? ` · ${payment.processed_by}` : ''}
                        {payment.tracking_number ? ` · #${payment.tracking_number}` : ''}
                      </Typography>
                      {payment.note && (
                        <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }} noWrap>
                          {payment.note}
                        </Typography>
                      )}
                    </Box>
                    <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                      <StreamChip name={payment.stream_name} color={payment.stream_color} />
                      <Chip size="small" variant="outlined" label={METHOD_LABEL[payment.method] || payment.method} />
                      <StatusChip
                        kind="payment"
                        status={Number(payment.work_balance || 0) <= 0 ? 'paid' : 'partly_paid'}
                      />
                    </Stack>
                    <Stack
                      direction="row"
                      spacing={2}
                      alignItems="center"
                      justifyContent={{ xs: 'space-between', md: 'flex-end' }}
                      sx={{ flexShrink: 0, minWidth: { md: 220 } }}
                    >
                      <Box sx={{ textAlign: { md: 'right' } }}>
                        <Typography variant="subtitle2">{formatCurrency(payment.amount)}</Typography>
                        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                          Balance {formatCurrency(payment.work_balance)}
                        </Typography>
                      </Box>
                      <RowActions
                        inline={0}
                        actions={[
                          {
                            label: 'Delete payment',
                            icon: 'solar:trash-bin-trash-bold-duotone',
                            color: 'error',
                            onClick: () => handleDeletePayment(payment.id),
                          },
                        ]}
                      />
                    </Stack>
                  </Stack>
                </Card>
              ))}
            </Stack>
          )}
          </>
          )}
        </Stack>
      </Container>

      <Dialog open={openCreate} onClose={handleCloseCreate} fullWidth maxWidth="sm">
        <DialogTitle>{formState.creditWork ? 'Receive credit payment' : 'Create payment'}</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            {!!errorMsg && openCreate && <Alert severity="error">{errorMsg}</Alert>}
            {formState.creditWork ? (
              <TextField
                label="Work"
                value={`${formState.creditWork.title}${
                  formState.creditWork.customer_name ? ` - ${formState.creditWork.customer_name}` : ''
                }`}
                InputProps={{ readOnly: true }}
              />
            ) : (
              <TextField
                select
                label="Work"
                value={formState.work}
                onChange={(event) => handleFormChange('work', event.target.value)}
              >
                {unpaidWorks.map((work) => (
                  <MenuItem key={work.id} value={work.id}>
                    {work.title} - Balance {formatCurrency(work.remaining_balance)}
                  </MenuItem>
                ))}
              </TextField>
            )}
            <TextField
              label="Amount"
              type="number"
              inputProps={{ min: 0, step: 0.01 }}
              value={formState.amount}
              onChange={(event) => handleFormChange('amount', event.target.value)}
              helperText={
                formState.creditWork
                  ? `Balance owed: ${formatCurrency(formState.creditWork.balance)}. Recorded with today's date and time.`
                  : undefined
              }
            />
            <TextField
              select
              label="Method"
              value={formState.method}
              onChange={(event) => handleFormChange('method', event.target.value)}
            >
              {PAYMENT_METHODS.map((method) => (
                <MenuItem key={method.value} value={method.value}>
                  {method.label}
                </MenuItem>
              ))}
            </TextField>
            <TextField
              label="Tracking number"
              value={formState.tracking_number}
              onChange={(event) => handleFormChange('tracking_number', event.target.value)}
            />
            <TextField
              label="Note"
              multiline
              minRows={2}
              value={formState.note}
              onChange={(event) => handleFormChange('note', event.target.value)}
            />
            {formState.creditWork && (
              <FormControlLabel
                control={
                  <Checkbox
                    checked={formState.auto_clear}
                    onChange={(event) => handleFormChange('auto_clear', event.target.checked)}
                  />
                }
                label="Auto-clear credit when this payment covers the full balance"
              />
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={handleCloseCreate}>Cancel</Button>
          <LoadingButton onClick={handleCreatePayment} loading={saving} variant="contained">
            Create
          </LoadingButton>
        </DialogActions>
      </Dialog>
    </>
  );
}
