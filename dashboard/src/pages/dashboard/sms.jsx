import { Helmet } from 'react-helmet-async';
import { useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Tabs from '@mui/material/Tabs';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import Switch from '@mui/material/Switch';
import Tooltip from '@mui/material/Tooltip';
import MenuItem from '@mui/material/MenuItem';
import Container from '@mui/material/Container';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import FormControlLabel from '@mui/material/FormControlLabel';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';

import { CONFIG } from 'src/config-global';
import { ListRow, ListRows } from 'src/components/list-row';
import { useToast } from 'src/components/toast';
import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';

// ----------------------------------------------------------------------

const metadata = { title: `SMS | Dashboard - ${CONFIG.appName}` };

const KIND_FILTERS = [
  { value: '', label: 'All types' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'work_completion', label: 'Work completion' },
  { value: 'debt_reminder', label: 'Debt reminder' },
  { value: 'other', label: 'Other' },
];

const STATUS_FILTERS = [
  { value: '', label: 'All results' },
  { value: 'queued', label: 'Sent' },
  { value: 'failed', label: 'Failed' },
];

const TEMPLATE_HELP = {
  work_completion: 'Sent to the customer when a job is marked complete (only for categories with completion SMS on).',
  debt_reminder: 'Sent automatically each day to customers whose credit is due soon or overdue, and used as the starting text for "Send reminder".',
};

// One SMS is 160 characters (70 if it contains emoji or special characters); longer messages cost more units.
function smsParts(text) {
  const length = (text || '').length;
  if (!length) return 0;
  // eslint-disable-next-line no-control-regex
  const unicode = /[^\x00-\x7F]/.test(text);
  const single = unicode ? 70 : 160;
  const multi = unicode ? 67 : 153;
  return length <= single ? 1 : Math.ceil(length / multi);
}

function ResultChip({ log }) {
  if (log.status === 'queued') return <Chip size="small" color="success" label="Sent" />;
  if (log.status === 'failed') {
    return (
      <Tooltip title={log.error || 'Failed'}>
        <Chip size="small" color="error" label="Failed" />
      </Tooltip>
    );
  }
  return <Chip size="small" label="Pending" />;
}

// ----------------------------------------------------------------------

function TemplateCard({ template, placeholders, onSaved }) {
  const toast = useToast();
  const [body, setBody] = useState(template.body);
  const [enabled, setEnabled] = useState(template.is_enabled);
  const [preview, setPreview] = useState(template.preview);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const dirty = body !== template.body || enabled !== template.is_enabled;

  useEffect(() => {
    setBody(template.body);
    setEnabled(template.is_enabled);
    setPreview(template.preview);
  }, [template]);

  // Live preview with example values, debounced.
  useEffect(() => {
    if (body === template.body) {
      setPreview(template.preview);
      setError('');
      return undefined;
    }
    const timer = setTimeout(async () => {
      try {
        const res = await axios.post(endpoints.services.smsPreview, { body });
        setPreview(res.data.preview);
        setError('');
      } catch (e) {
        setError(extractErrorMessage(e));
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [body, template]);

  const insert = (name) => setBody((prev) => `${prev}{${name}}`);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      await axios.put(endpoints.services.smsTemplate(template.kind), { body, is_enabled: enabled });
      toast.success(`${template.label} message saved`);
      await onSaved();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card sx={{ p: 3 }}>
      <Stack direction="row" justifyContent="space-between" alignItems="flex-start" spacing={2} sx={{ mb: 1 }}>
        <Box>
          <Typography variant="h6">{template.label}</Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }}>
            {TEMPLATE_HELP[template.kind]}
          </Typography>
        </Box>
        <FormControlLabel
          control={<Switch checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />}
          label={enabled ? 'On' : 'Off'}
        />
      </Stack>

      <TextField
        value={body}
        onChange={(e) => setBody(e.target.value)}
        multiline
        minRows={3}
        fullWidth
        error={!!error}
        helperText={error || `${body.length} characters · ${smsParts(preview)} SMS unit(s) per message`}
        sx={{ mt: 1 }}
      />

      <Typography variant="caption" component="div" sx={{ mt: 1.5, mb: 0.75, color: 'text.secondary' }}>
        Click to insert a placeholder:
      </Typography>
      <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap>
        {Object.entries(placeholders).map(([name, description]) => (
          <Tooltip key={name} title={description}>
            <Chip size="small" variant="outlined" label={`{${name}}`} onClick={() => insert(name)} />
          </Tooltip>
        ))}
      </Stack>

      <Typography variant="subtitle2" sx={{ mt: 2.5, mb: 0.75 }}>
        Preview (example customer)
      </Typography>
      <Box
        sx={{
          p: 1.5,
          borderRadius: 1.5,
          bgcolor: 'background.neutral',
          typography: 'body2',
          whiteSpace: 'pre-wrap',
        }}
      >
        {preview}
      </Box>

      <Stack direction="row" spacing={1} justifyContent="flex-end" sx={{ mt: 2 }}>
        <Button disabled={body === template.default_body} onClick={() => setBody(template.default_body)}>
          Restore default wording
        </Button>
        <LoadingButton variant="contained" disabled={!dirty || !!error} loading={saving} onClick={save}>
          Save
        </LoadingButton>
      </Stack>
    </Card>
  );
}

// ----------------------------------------------------------------------

function HistoryTab() {
  const toast = useToast();
  const [rows, setRows] = useState([]);
  const [count, setCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [kind, setKind] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [resending, setResending] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(endpoints.services.smsLogs, {
        params: { kind: kind || undefined, status: statusFilter || undefined, search: search || undefined },
      });
      setRows(res.data.results || []);
      setCount(res.data.count || 0);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [kind, statusFilter, search]);

  useEffect(() => {
    const timer = setTimeout(load, search ? 300 : 0);
    return () => clearTimeout(timer);
  }, [load, search]);

  useRealtimeUpdate(load, ['work', 'payment']);

  const resend = async () => {
    setResending(true);
    try {
      await axios.post(endpoints.services.smsResend(selected.id));
      toast.success('SMS sent again');
      setSelected(null);
      await load();
    } catch (e) {
      toast.error(extractErrorMessage(e));
      await load();
    } finally {
      setResending(false);
    }
  };

  return (
    <Stack spacing={2}>
      <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1.5}>
        <TextField select label="Type" value={kind} onChange={(e) => setKind(e.target.value)} sx={{ minWidth: 180 }}>
          {KIND_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          select
          label="Result"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          sx={{ minWidth: 160 }}
        >
          {STATUS_FILTERS.map((o) => (
            <MenuItem key={o.value} value={o.value}>
              {o.label}
            </MenuItem>
          ))}
        </TextField>
        <TextField
          label="Search phone or message"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          sx={{ flexGrow: 1 }}
        />
      </Stack>

      {error && <Alert severity="error">{error}</Alert>}

      <ListRows
        loading={loading}
        items={rows}
        emptyIcon="solar:chat-round-dots-bold-duotone"
        emptyTitle="No SMS yet"
        emptyDescription="Messages sent to customers will appear here."
      >
        {rows.map((log) => (
          <ListRow
            key={log.id}
            onClick={() => setSelected(log)}
            title={log.recipients_count === 1 ? log.recipients : `${log.recipients_count} customers`}
            subtitle={log.message}
            meta={`${new Date(log.created_at).toLocaleString()}${
              log.work_title || log.template_title ? ` · ${log.work_title || log.template_title}` : ''
            }`}
            chips={
              <>
                <Chip size="small" variant="outlined" label={log.kind_display} />
                <ResultChip log={log} />
              </>
            }
          />
        ))}
      </ListRows>
      {count > rows.length && (
        <Typography variant="caption" sx={{ color: 'text.secondary' }}>
          Showing the latest {rows.length} of {count}. Use the filters to narrow down.
        </Typography>
      )}

      <Dialog open={!!selected} onClose={() => !resending && setSelected(null)} maxWidth="sm" fullWidth>
        <DialogTitle>{selected?.kind_display} SMS</DialogTitle>
        <DialogContent>
          <Stack spacing={1.5}>
            <Stack direction="row" spacing={1} alignItems="center">
              {selected && <ResultChip log={selected} />}
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                {selected && new Date(selected.created_at).toLocaleString()} · by {selected?.created_by_name}
              </Typography>
            </Stack>
            {selected?.status === 'failed' && <Alert severity="error">{selected.error}</Alert>}
            {(selected?.work_title || selected?.template_title) && (
              <Typography variant="body2">
                {selected.work_title ? `Job: ${selected.work_title}` : `Template: ${selected.template_title}`}
              </Typography>
            )}
            <Box sx={{ p: 1.5, borderRadius: 1.5, bgcolor: 'background.neutral', whiteSpace: 'pre-wrap' }}>
              <Typography variant="body2">{selected?.message}</Typography>
            </Box>
            <Typography variant="caption" sx={{ color: 'text.secondary', wordBreak: 'break-all' }}>
              To ({selected?.recipients_count}): {selected?.recipients?.split(',').join(', ')}
            </Typography>
            {selected?.request_id && (
              <Typography variant="caption" sx={{ color: 'text.disabled' }}>
                Teleconic request: {selected.request_id}
              </Typography>
            )}
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setSelected(null)} disabled={resending}>
            Close
          </Button>
          {selected?.status === 'failed' && (
            <LoadingButton variant="contained" loading={resending} onClick={resend}>
              Send again
            </LoadingButton>
          )}
        </DialogActions>
      </Dialog>
    </Stack>
  );
}

// ----------------------------------------------------------------------

function MessagesTab() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await axios.get(endpoints.services.smsTemplates);
      setData(res.data);
      setError('');
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!data) return null;

  return (
    <Stack spacing={3}>
      {data.templates.map((template) => (
        <TemplateCard key={template.kind} template={template} placeholders={data.placeholders} onSaved={load} />
      ))}
      <Typography variant="caption" sx={{ color: 'text.secondary' }}>
        Marketing messages are edited under Marketing &gt; Message templates.
      </Typography>
    </Stack>
  );
}

// ----------------------------------------------------------------------

export default function SmsPage() {
  const [tab, setTab] = useState('history');
  const [balance, setBalance] = useState(null);

  useEffect(() => {
    axios
      .get(endpoints.services.smsBalance)
      .then((res) => setBalance(res.data))
      .catch(() => setBalance(null));
  }, []);

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="lg">
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
          <Typography variant="h4">SMS</Typography>
          {balance && !balance.error && (
            <Chip color="primary" variant="outlined" label={`SMS balance: ${balance.balance}`} />
          )}
        </Stack>

        {balance?.configured === false && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            SMS is not set up. Add TELECONIC_API_KEY and TELECONIC_SENDER_ID to the server .env file.
          </Alert>
        )}
        {balance?.configured && balance?.error && (
          <Alert severity="warning" sx={{ mb: 2 }}>
            Could not reach Teleconic: {balance.error}
          </Alert>
        )}

        <Tabs value={tab} onChange={(_, value) => setTab(value)} sx={{ mb: 3 }}>
          <Tab value="history" label="Sent messages" />
          <Tab value="messages" label="Automatic messages" />
        </Tabs>

        {tab === 'history' ? <HistoryTab /> : <MessagesTab />}
      </Container>
    </>
  );
}
