import { Helmet } from 'react-helmet-async';
import { useCallback, useEffect, useState } from 'react';

import Chip from '@mui/material/Chip';

import Card from '@mui/material/Card';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Container from '@mui/material/Container';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import LoadingButton from '@mui/lab/LoadingButton';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { CONFIG } from 'src/config-global';
import { ListRow, ListRows } from 'src/components/list-row';
import { useToast } from 'src/components/toast';
import { StatusChip } from 'src/components/status-chip';

// ----------------------------------------------------------------------

const metadata = { title: `Marketing templates | Dashboard - ${CONFIG.appName}` };

export default function MarketingMessagesPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({ title: '', message: '', link_url: '', link_text: '' });
  const [saving, setSaving] = useState(false);
  const toast = useToast();
  const [balance, setBalance] = useState(null);
  const [logs, setLogs] = useState([]);
  const [recipientCount, setRecipientCount] = useState(0);
  const [sendRow, setSendRow] = useState(null);
  const [sending, setSending] = useState(false);

  const loadSms = useCallback(async () => {
    const [balanceRes, logsRes, listRes] = await Promise.allSettled([
      axios.get(endpoints.services.smsBalance),
      axios.get(endpoints.services.smsLogs),
      axios.get(endpoints.services.marketingList),
    ]);
    if (balanceRes.status === 'fulfilled') setBalance(balanceRes.value.data);
    if (logsRes.status === 'fulfilled') setLogs(normalizeListResponse(logsRes.value.data).slice(0, 10));
    if (listRes.status === 'fulfilled') setRecipientCount(listRes.value.data.count || 0);
  }, []);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(endpoints.services.marketingMessages);
      setRows(normalizeListResponse(res.data));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    loadSms();
  }, [load, loadSms]);

  const handleSend = async () => {
    if (!sendRow) return;
    setSending(true);
    setError('');
    try {
      const res = await axios.post(endpoints.services.marketingMessageSend(sendRow.id), {});
      toast.success(`"${sendRow.title}" sent to ${res.data.recipients_count} customers`);
      setSendRow(null);
      await Promise.all([load(), loadSms()]);
    } catch (e) {
      setError(extractErrorMessage(e));
      setSendRow(null);
      await loadSms();
    } finally {
      setSending(false);
    }
  };

  const [editingId, setEditingId] = useState(null);

  const openEdit = (row) => {
    setEditingId(row.id);
    setForm({
      title: row.title,
      message: row.message,
      link_url: row.link_url || '',
      link_text: row.link_text || '',
    });
    setOpen(true);
  };

  const openNew = () => {
    setEditingId(null);
    setForm({ title: '', message: '', link_url: '', link_text: '' });
    setOpen(true);
  };

  const handleCreate = async () => {
    setSaving(true);
    setError('');
    try {
      const payload = {
        title: form.title,
        message: form.message,
        link_url: form.link_url || '',
        link_text: form.link_text || '',
      };
      if (editingId) {
        await axios.patch(`${endpoints.services.marketingMessages}${editingId}/`, payload);
      } else {
        await axios.post(endpoints.services.marketingMessages, { ...payload, is_active: true });
      }
      setOpen(false);
      setEditingId(null);
      setForm({ title: '', message: '', link_url: '', link_text: '' });
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const toggle = async (id) => {
    setError('');
    try {
      await axios.post(endpoints.services.marketingMessageToggle(id));
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="lg">
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
          <Typography variant="h4">Marketing templates</Typography>
          <Button variant="contained" onClick={openNew}>
            New template
          </Button>
        </Stack>

        {balance && balance.configured === false && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            SMS is not set up. Add TELECONIC_API_KEY and TELECONIC_SENDER_ID to the server .env file.
          </Alert>
        )}
        {balance && balance.configured !== false && balance.error && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Could not read the SMS balance: {balance.error}
          </Alert>
        )}
        {balance && !balance.error && (
          <Stack direction="row" spacing={1} sx={{ mb: 2 }} flexWrap="wrap" useFlexGap>
            <Chip label={`SMS balance: ${balance.balance}`} color="primary" variant="outlined" />
            <Chip label={`${recipientCount} customers can receive marketing`} variant="outlined" />
            {balance.sender_ids?.length > 0 && (
              <Chip label={`Sender: ${balance.sender_ids.join(', ')}`} variant="outlined" />
            )}
          </Stack>
        )}

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <ListRows
          loading={loading}
          items={rows}
          emptyIcon="solar:letter-bold-duotone"
          emptyTitle="No message templates yet"
          emptyDescription="Create a template to reuse for customer messages."
        >
          {rows.map((r) => (
            <ListRow
              key={r.id}
              title={r.title}
              subtitle={r.message}
              meta={`Used ${r.times_used} ${r.times_used === 1 ? 'time' : 'times'}${
                r.last_used ? ` · last ${new Date(r.last_used).toLocaleDateString()}` : ''
              }`}
              chips={<StatusChip kind="active" status={!!r.is_active} />}
              extra={
                <Button
                  size="small"
                  variant="contained"
                  disabled={!r.is_active || recipientCount === 0}
                  onClick={() => setSendRow(r)}
                >
                  Send
                </Button>
              }
              actions={[
                { label: 'Edit', icon: 'solar:pen-bold', onClick: () => openEdit(r) },
                {
                  label: r.is_active ? 'Deactivate' : 'Activate',
                  icon: r.is_active ? 'solar:eye-closed-bold' : 'solar:eye-bold',
                  onClick: () => toggle(r.id),
                },
              ]}
            />
          ))}
        </ListRows>

        <Typography variant="h6" sx={{ mt: 4, mb: 1.5 }}>
          Recent SMS
        </Typography>
        <ListRows
          items={logs}
          emptyIcon="solar:chat-round-dots-bold-duotone"
          emptyTitle="No SMS sent yet"
        >
          {logs.map((log) => (
            <ListRow
              key={log.id}
              title={log.template_title || log.work_title || log.kind_display}
              subtitle={log.message}
              meta={`${new Date(log.created_at).toLocaleString()} · ${log.kind_display}`}
              chips={
                log.status === 'queued' ? (
                  <Chip size="small" variant="soft" color="success" label="Sent" />
                ) : (
                  <Chip size="small" variant="soft" color={log.status === 'failed' ? 'error' : 'default'} label={log.error || log.status} />
                )
              }
              amount={`${log.recipients_count} ${log.recipients_count === 1 ? 'recipient' : 'recipients'}`}
            />
          ))}
        </ListRows>

        <Dialog open={!!sendRow} onClose={() => !sending && setSendRow(null)} maxWidth="xs" fullWidth>
          <DialogTitle>Send &quot;{sendRow?.title}&quot;?</DialogTitle>
          <DialogContent>
            <Typography variant="body2" sx={{ mb: 2 }}>
              This sends an SMS to {recipientCount} customers who have not opted out. Each message is charged to the
              SMS balance.
            </Typography>
            <Card variant="outlined" sx={{ p: 1.5, whiteSpace: 'pre-wrap', typography: 'body2' }}>
              {sendRow?.message}
              {sendRow?.link_url ? `\n\n${sendRow.link_text || sendRow.link_url}: ${sendRow.link_url}` : ''}
            </Card>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setSendRow(null)} disabled={sending}>
              Cancel
            </Button>
            <LoadingButton variant="contained" loading={sending} onClick={handleSend}>
              Send to {recipientCount} customers
            </LoadingButton>
          </DialogActions>
        </Dialog>

        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>{editingId ? 'Edit template' : 'New template'}</DialogTitle>
          <DialogContent sx={{ pt: 2 }}>
            <Stack spacing={2}>
              <TextField
                label="Title"
                value={form.title}
                onChange={(e) => setForm((p) => ({ ...p, title: e.target.value }))}
                fullWidth
              />
              <TextField
                label="Message"
                value={form.message}
                onChange={(e) => setForm((p) => ({ ...p, message: e.target.value }))}
                fullWidth
                multiline
                minRows={3}
              />
              <TextField
                label="Link URL (optional)"
                value={form.link_url}
                onChange={(e) => setForm((p) => ({ ...p, link_url: e.target.value }))}
                fullWidth
              />
              <TextField
                label="Link text (optional)"
                value={form.link_text}
                onChange={(e) => setForm((p) => ({ ...p, link_text: e.target.value }))}
                fullWidth
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <LoadingButton variant="contained" loading={saving} onClick={handleCreate}>
              Save
            </LoadingButton>
          </DialogActions>
        </Dialog>
      </Container>
    </>
  );
}
