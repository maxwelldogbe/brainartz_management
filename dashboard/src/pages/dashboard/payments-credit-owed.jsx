import { useCallback, useEffect, useState } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import MenuItem from '@mui/material/MenuItem';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { useToast } from 'src/components/toast';
import { Iconify } from 'src/components/iconify';
import { EmptyState } from 'src/components/empty-state';
import { RowActions } from 'src/components/row-actions';
import { StatusChip } from 'src/components/status-chip';
import { CardRowsSkeleton } from 'src/components/list-skeleton';
import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';
import { StreamChip, useStreams, ALL_STREAMS } from 'src/components/stream';

// ----------------------------------------------------------------------
// "Credit owed" tab on the Payments screen. Replaces the former Credit works screen.
// Credit is cleared only by payments covering the balance, or by an admin write-off
// with a note (recorded separately and never counted as cash received).

const STATUS_FILTERS = [
  { value: 'pending', label: 'Pending' },
  { value: 'cleared', label: 'Cleared' },
  { value: 'all', label: 'All' },
];

const formatCurrency = (value) =>
  Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export function CreditOwedTab({ admin, refreshKey, onReceivePayment }) {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [statusFilter, setStatusFilter] = useState('pending');
  const [streamFilter, setStreamFilter] = useState(ALL_STREAMS);
  const { streams } = useStreams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [clearingId, setClearingId] = useState(null);
  const [remindingId, setRemindingId] = useState(null);
  const [reminder, setReminder] = useState(null);
  const [sendingReminder, setSendingReminder] = useState(false);

  const [writeOffRow, setWriteOffRow] = useState(null);
  const [writeOffNote, setWriteOffNote] = useState('');
  const [savingWriteOff, setSavingWriteOff] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(endpoints.services.paymentsCreditOwed, {
        params: { status: statusFilter, stream: streamFilter === ALL_STREAMS ? undefined : streamFilter },
      });
      setRows(normalizeListResponse(res.data));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [statusFilter, streamFilter]);

  useEffect(() => {
    load();
  }, [load, refreshKey]);

  useRealtimeUpdate(load, ['work', 'payment', 'creditwriteoff']);

  // Paid in full but recorded without auto-clear: allowed, because payments cover it.
  const handleClearPaid = async (row) => {
    setClearingId(row.id);
    setError('');
    try {
      await axios.post(endpoints.services.paymentsClearPaidCredit, { work: row.id });
      toast.success('Credit cleared');
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setClearingId(null);
    }
  };

  // Load the reminder text so it can be checked or edited before sending.
  const openReminder = async (row) => {
    setRemindingId(row.id);
    setError('');
    try {
      const res = await axios.get(endpoints.services.paymentsDebtReminderPreview, { params: { work: row.id } });
      setReminder({ row, message: res.data.message, phone: res.data.phone });
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setRemindingId(null);
    }
  };

  const handleSendReminder = async () => {
    if (!reminder?.message.trim()) return;
    setSendingReminder(true);
    try {
      await axios.post(endpoints.services.paymentsSendDebtReminder, {
        work: reminder.row.id,
        message: reminder.message.trim(),
      });
      toast.success(`Reminder sent to ${reminder.row.customer_name || reminder.phone}`);
      setReminder(null);
      await load();
    } catch (e) {
      toast.error(extractErrorMessage(e));
    } finally {
      setSendingReminder(false);
    }
  };

  const handleWriteOff = async () => {
    if (!writeOffRow || !writeOffNote.trim()) return;
    setSavingWriteOff(true);
    setError('');
    try {
      await axios.post(endpoints.services.paymentsWriteOffCredit, {
        work: writeOffRow.id,
        note: writeOffNote.trim(),
      });
      toast.success(`${formatCurrency(writeOffRow.balance)} written off (not counted as cash)`);
      setWriteOffRow(null);
      setWriteOffNote('');
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSavingWriteOff(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Stack direction="row" spacing={1} alignItems="center">
        <TextField
          select
          label="Status"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          sx={{ minWidth: 180 }}
        >
          {STATUS_FILTERS.map((opt) => (
            <MenuItem key={opt.value} value={opt.value}>
              {opt.label}
            </MenuItem>
          ))}
        </TextField>
        {streams.length > 1 && (
          <TextField
            select
            label="Stream"
            value={streamFilter}
            onChange={(e) => setStreamFilter(e.target.value)}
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
        <Chip size="small" variant="soft" label={`Showing: ${rows.length}`} />
      </Stack>

      {!!error && (
        <Alert severity="error" onClose={() => setError('')}>
          {error}
        </Alert>
      )}

      {loading && rows.length === 0 && <CardRowsSkeleton />}

      {!loading && rows.length === 0 && (
        <Card>
          <EmptyState
            icon="solar:hand-money-bold-duotone"
            title={statusFilter === 'pending' ? 'No credit owed' : 'No credit works found'}
            description={
              statusFilter === 'pending'
                ? 'Every credit work is paid up. Nice.'
                : 'Try another status filter.'
            }
          />
        </Card>
      )}

      {rows.length > 0 && (
        <Stack spacing={1.5}>
          {rows.map((row) => {
            const balance = Number(row.balance || 0);
            const writtenOff = Number(row.written_off || 0);
            const cleared = row.credit_status === 'cleared';
            return (
              <Card key={row.id} sx={{ px: { xs: 2, md: 2.5 }, py: 1.5 }}>
                <Stack
                  direction={{ xs: 'column', md: 'row' }}
                  spacing={{ xs: 1, md: 2 }}
                  alignItems={{ md: 'center' }}
                >
                  <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
                    <Typography variant="subtitle2" noWrap>
                      {row.customer_name || 'No customer'}
                      {row.customer_phone ? ` · ${row.customer_phone}` : ''}
                    </Typography>
                    <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }} noWrap>
                      {row.title}
                    </Typography>
                    <Typography variant="caption" component="div" sx={{ color: 'text.disabled' }}>
                      Total {formatCurrency(row.price)} · Paid {formatCurrency(row.amount_paid)} ·{' '}
                      {row.days_outstanding} days outstanding
                    </Typography>
                    {row.due_date && (
                      <Typography
                        variant="caption"
                        component="div"
                        sx={{ color: row.is_overdue ? 'error.main' : 'text.secondary' }}
                      >
                        Due {row.due_date}{row.is_overdue ? ' · Overdue' : ''}
                      </Typography>
                    )}
                    {row.reminder_count > 0 && (
                      <Typography variant="caption" component="div" sx={{ color: 'text.disabled' }}>
                        {row.reminder_count} reminder{row.reminder_count === 1 ? '' : 's'} sent · last{' '}
                        {new Date(row.last_reminder_sent_at).toLocaleDateString()}
                      </Typography>
                    )}
                  </Box>

                  <Stack direction="row" spacing={0.75} alignItems="center" flexWrap="wrap" useFlexGap>
                    <StreamChip name={row.stream_name} color={row.stream_color} />
                    <StatusChip kind="credit" status={row.credit_status} />
                    {writtenOff > 0 && (
                      <Chip
                        size="small"
                        variant="outlined"
                        color="error"
                        label={`Written off (not cash): ${formatCurrency(writtenOff)}`}
                      />
                    )}
                  </Stack>

                  <Stack
                    direction="row"
                    spacing={1}
                    alignItems="center"
                    justifyContent={{ xs: 'space-between', md: 'flex-end' }}
                    sx={{ flexShrink: 0, minWidth: { md: 260 } }}
                  >
                    <Box sx={{ textAlign: { md: 'right' } }}>
                      <Typography variant="subtitle2">{formatCurrency(balance)}</Typography>
                      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                        Balance
                      </Typography>
                    </Box>
                    {(!cleared || row.needs_clearing) && (
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        {balance > 0 && (
                          <Button
                            size="small"
                            variant="outlined"
                            color="primary"
                            startIcon={<Iconify icon="solar:hand-money-bold-duotone" />}
                            onClick={() => onReceivePayment(row)}
                          >
                            Receive payment
                          </Button>
                        )}
                        {balance > 0 && row.customer_phone && (
                          <LoadingButton
                            size="small"
                            variant="text"
                            loading={remindingId === row.id}
                            startIcon={<Iconify icon="solar:chat-round-dots-bold-duotone" />}
                            onClick={() => openReminder(row)}
                          >
                            Send reminder
                          </LoadingButton>
                        )}
                        {row.needs_clearing && (
                          <LoadingButton
                            size="small"
                            variant="outlined"
                            loading={clearingId === row.id}
                            onClick={() => handleClearPaid(row)}
                          >
                            Clear (paid in full)
                          </LoadingButton>
                        )}
                        {admin && balance > 0 && (
                          <RowActions
                            inline={0}
                            actions={[
                              {
                                label: 'Write off balance',
                                icon: 'solar:document-medicine-bold-duotone',
                                color: 'error',
                                onClick: () => {
                                  setWriteOffRow(row);
                                  setWriteOffNote('');
                                },
                              },
                            ]}
                          />
                        )}
                      </Stack>
                    )}
                  </Stack>
                </Stack>
              </Card>
            );
          })}
        </Stack>
      )}

      <Dialog open={!!reminder} onClose={() => !sendingReminder && setReminder(null)} fullWidth maxWidth="sm">
        <DialogTitle>Send payment reminder</DialogTitle>
        <DialogContent>
          <Typography variant="body2" sx={{ mb: 2, color: 'text.secondary' }}>
            To {reminder?.row.customer_name} ({reminder?.phone}). Edit the message if needed; changes apply to this
            reminder only.
          </Typography>
          <TextField
            value={reminder?.message || ''}
            onChange={(e) => setReminder((prev) => ({ ...prev, message: e.target.value }))}
            multiline
            minRows={4}
            fullWidth
            helperText={`${reminder?.message.length || 0} characters`}
          />
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setReminder(null)} disabled={sendingReminder}>
            Cancel
          </Button>
          <LoadingButton
            variant="contained"
            loading={sendingReminder}
            disabled={!reminder?.message.trim()}
            onClick={handleSendReminder}
          >
            Send SMS
          </LoadingButton>
        </DialogActions>
      </Dialog>

      <Dialog open={!!writeOffRow} onClose={() => setWriteOffRow(null)} fullWidth maxWidth="xs">
        <DialogTitle>Write off balance</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="warning">
              This writes off {formatCurrency(writeOffRow?.balance)} on &quot;{writeOffRow?.title}&quot; and
              clears the credit. It is logged as a write-off, not a payment, and is not counted as cash
              received in sales reports.
            </Alert>
            <TextField
              label="Note (required)"
              required
              multiline
              minRows={2}
              value={writeOffNote}
              onChange={(e) => setWriteOffNote(e.target.value)}
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button variant="outlined" onClick={() => setWriteOffRow(null)}>
            Cancel
          </Button>
          <LoadingButton
            color="error"
            variant="outlined"
            loading={savingWriteOff}
            disabled={!writeOffNote.trim()}
            onClick={handleWriteOff}
          >
            Write off
          </LoadingButton>
        </DialogActions>
      </Dialog>
    </Stack>
  );
}
