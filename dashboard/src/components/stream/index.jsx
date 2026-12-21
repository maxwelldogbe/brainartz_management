import { useMemo, useState, useEffect, useCallback } from 'react';

import Box from '@mui/material/Box';
import Tab from '@mui/material/Tab';
import Chip from '@mui/material/Chip';
import Tabs from '@mui/material/Tabs';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import TextField from '@mui/material/TextField';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';

import { space } from 'src/theme/tokens';

// ----------------------------------------------------------------------
// Streams (business lines): shared chip, tabs, data hook and create/edit dialog.
// Every screen that splits data by stream uses these, so there is one look and
// one set of rules (e.g. when tabs are hidden) across the dashboard.

export const ALL_STREAMS = 'all';

const DOT = space(2);

function Dot({ color }) {
  return (
    <Box
      component="span"
      sx={{ width: DOT, height: DOT, borderRadius: '50%', flexShrink: 0, bgcolor: color || 'text.disabled' }}
    />
  );
}

/** Small chip naming the stream a record belongs to. `shared` renders the Shared expense chip. */
export function StreamChip({ name, color, shared = false, sx }) {
  if (shared) {
    return <Chip size="small" variant="outlined" label="Shared" sx={sx} />;
  }
  if (!name) return null;
  return (
    <Chip
      size="small"
      variant="soft"
      label={name}
      icon={<Dot color={color} />}
      sx={{ '& .MuiChip-icon': { ml: 1, mr: -0.25 }, ...sx }}
    />
  );
}

let cache = null;
let inflight = null;

/** All streams (active and inactive), ordered by display order. Shared across screens. */
export function useStreams() {
  const [streams, setStreams] = useState(cache || []);
  const [loading, setLoading] = useState(!cache);

  const reload = useCallback(async () => {
    inflight = inflight || axios.get(endpoints.services.streams).finally(() => {
      inflight = null;
    });
    try {
      const res = await inflight;
      cache = Array.isArray(res.data) ? res.data : [];
      setStreams(cache);
    } catch {
      // Streams are decoration on most screens; leave the last known list.
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    reload();
  }, [reload]);

  const activeStreams = useMemo(() => streams.filter((s) => s.is_active), [streams]);
  return { streams, activeStreams, loading, reload };
}

/**
 * Streams to offer as tabs: every active stream, plus inactive ones only if records
 * in the current view use them. `usedIds` is the set of stream ids in that view.
 */
export function tabStreams(streams, usedIds) {
  const used = new Set([...(usedIds || [])].map(String));
  return streams.filter((s) => s.is_active || used.has(String(s.id)));
}

/**
 * "All" plus one tab per stream. Hidden when there is only one stream to show.
 * value is ALL_STREAMS or a stream id.
 */
export function StreamTabs({ streams, value, onChange, sx }) {
  if (!streams || streams.length <= 1) return null;
  return (
    <Tabs
      value={String(value)}
      onChange={(_, next) => onChange(next === ALL_STREAMS ? ALL_STREAMS : Number(next))}
      variant="scrollable"
      allowScrollButtonsMobile
      sx={sx}
    >
      <Tab value={ALL_STREAMS} label="All" />
      {streams.map((s) => (
        <Tab
          key={s.id}
          value={String(s.id)}
          iconPosition="start"
          icon={<Dot color={s.color} />}
          label={s.is_active ? s.name : `${s.name} (inactive)`}
        />
      ))}
    </Tabs>
  );
}

/** Match helper for client-side filtering by the selected tab. */
export function inStream(selected, streamId) {
  return selected === ALL_STREAMS || String(selected) === String(streamId);
}

// ----------------------------------------------------------------------

const EMPTY = { name: '', color: '#3B82F6', display_order: 0 };

/** Create or edit a stream. Calls onSaved(stream) with the saved record. */
export function StreamFormDialog({ open, stream, onClose, onSaved }) {
  const [form, setForm] = useState(EMPTY);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (open) {
      setForm(
        stream
          ? { name: stream.name, color: stream.color || '', display_order: stream.display_order ?? 0 }
          : EMPTY
      );
      setError('');
    }
  }, [open, stream]);

  const save = async () => {
    setSaving(true);
    setError('');
    try {
      const payload = {
        name: form.name.trim(),
        color: form.color.trim(),
        display_order: Number(form.display_order) || 0,
      };
      const res = stream
        ? await axios.patch(endpoints.services.stream(stream.id), payload)
        : await axios.post(endpoints.services.streams, payload);
      await onSaved(res.data);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open={open} onClose={() => !saving && onClose()} maxWidth="xs" fullWidth>
      <DialogTitle>{stream ? 'Edit stream' : 'New stream'}</DialogTitle>
      <DialogContent>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          <TextField
            label="Name"
            value={form.name}
            onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
            required
            autoFocus
            fullWidth
          />
          <Stack direction="row" spacing={1.5} alignItems="center">
            <TextField
              label="Color (hex)"
              value={form.color}
              onChange={(e) => setForm((p) => ({ ...p, color: e.target.value }))}
              helperText="Used for the chip and tab dot. Optional."
              fullWidth
            />
            <StreamChip name={form.name || 'Preview'} color={form.color} />
          </Stack>
          <TextField
            label="Display order"
            type="number"
            inputProps={{ min: 0 }}
            value={form.display_order}
            onChange={(e) => setForm((p) => ({ ...p, display_order: e.target.value }))}
            helperText="Lower numbers appear first in tabs."
            fullWidth
          />
        </Stack>
      </DialogContent>
      <DialogActions>
        <Button onClick={onClose} disabled={saving}>
          Cancel
        </Button>
        <LoadingButton variant="contained" loading={saving} disabled={!form.name.trim()} onClick={save}>
          Save
        </LoadingButton>
      </DialogActions>
    </Dialog>
  );
}
