import { Helmet } from 'react-helmet-async';
import { useCallback, useEffect, useState } from 'react';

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
import MenuItem from '@mui/material/MenuItem';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { CONFIG } from 'src/config-global';

import { ListRow, ListRows } from 'src/components/list-row';
import { StatusChip } from 'src/components/status-chip';
import { StreamChip, useStreams, StreamFormDialog } from 'src/components/stream';

// ----------------------------------------------------------------------

const metadata = { title: `Job categories | Dashboard - ${CONFIG.appName}` };

const ADD_STREAM = '__add_stream__';

const UNIT_LABEL = { pages: 'page', pieces: 'piece', sq_ft: 'sq ft', flat: 'flat rate' };
const formatRate = (row) => {
  const rate = Number(row.unit_rate || 0).toFixed(2);
  return row.pricing_unit === 'flat' ? `${rate} flat` : `${rate} / ${UNIT_LABEL[row.pricing_unit] || row.pricing_unit}`;
};

const defaultForm = {
  stream: '',
  name: '',
  description: '',
  color: '#3B82F6',
  send_completion_notification: false,
  requires_customer_info: false,
  default_material: '',
  unit_rate: '0',
  pricing_unit: 'flat',
};

export default function JobCategoriesPage() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [open, setOpen] = useState(false);
  const [editId, setEditId] = useState(null);
  const [form, setForm] = useState(defaultForm);
  const [saving, setSaving] = useState(false);
  const [materials, setMaterials] = useState([]);
  const { streams, activeStreams, reload: reloadStreams } = useStreams();
  const [originalStream, setOriginalStream] = useState('');
  const [streamDialogOpen, setStreamDialogOpen] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(endpoints.services.categories);
      setRows(normalizeListResponse(res.data));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    axios.get(endpoints.services.materials).then((res) => setMaterials(normalizeListResponse(res.data))).catch(() => {});
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openCreate = () => {
    setEditId(null);
    // Preselect when there is only one stream; otherwise the admin must choose.
    setForm({ ...defaultForm, stream: activeStreams.length === 1 ? activeStreams[0].id : '' });
    setOriginalStream('');
    setOpen(true);
  };

  const openEdit = (row) => {
    setEditId(row.id);
    setOriginalStream(row.stream);
    setForm({
      stream: row.stream,
      name: row.name,
      description: row.description || '',
      color: row.color || '#3B82F6',
      send_completion_notification: !!row.send_completion_notification,
      requires_customer_info: !!row.requires_customer_info,
      default_material: row.default_material || '',
      unit_rate: row.unit_rate || '0',
      pricing_unit: row.pricing_unit || 'flat',
    });
    setOpen(true);
  };

  const handleSave = async () => {
    setSaving(true);
    setError('');
    try {
      const payload = {
        stream: form.stream,
        name: form.name,
        description: form.description,
        color: form.color,
        send_completion_notification: form.send_completion_notification,
        requires_customer_info: form.requires_customer_info,
        default_material: form.default_material || null,
        material: form.default_material || null,
        unit_rate: Number(form.unit_rate),
        pricing_unit: form.pricing_unit,
      };
      if (editId) {
        await axios.patch(endpoints.services.category(editId), payload);
      } else {
        await axios.post(endpoints.services.categories, payload);
      }
      setOpen(false);
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const toggleActive = async (id) => {
    setError('');
    try {
      await axios.post(endpoints.services.categoryToggleActive(id));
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

      <Container maxWidth="md">
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 2 }}>
          <Typography variant="h4">Job categories</Typography>
          <Button variant="contained" onClick={openCreate}>
            Add category
          </Button>
        </Stack>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <ListRows
          loading={loading}
          items={rows}
          emptyIcon="solar:tag-bold-duotone"
          emptyTitle="No job categories yet"
          emptyDescription="Add categories to organise works."
        >
          {rows.map((r) => (
            <ListRow
              key={r.id}
              accent={r.color}
              title={r.name}
              subtitle={r.description}
              meta={`${r.default_material_name || 'No material'} · ${r.works_count} works`}
              chips={
                <>
                  <StreamChip name={r.stream_name} color={r.stream_color} />
                  <StatusChip kind="active" status={!!r.is_active} />
                </>
              }
              amount={formatRate(r)}
              actions={[
                { label: 'Edit', icon: 'solar:pen-bold', onClick: () => openEdit(r) },
                {
                  label: r.is_active ? 'Deactivate' : 'Activate',
                  icon: r.is_active ? 'solar:eye-closed-bold' : 'solar:eye-bold',
                  onClick: () => toggleActive(r.id),
                },
              ]}
            />
          ))}
        </ListRows>

        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>{editId ? 'Edit category' : 'New category'}</DialogTitle>
          <DialogContent sx={{ pt: 2 }}>
            <Stack spacing={2}>
              <TextField
                select
                required
                label="Stream"
                value={form.stream}
                onChange={(e) => {
                  if (e.target.value === ADD_STREAM) {
                    setStreamDialogOpen(true);
                    return;
                  }
                  setForm((p) => ({ ...p, stream: e.target.value }));
                }}
                helperText="Business line for this category. New works take this stream."
                fullWidth
              >
                {streams
                  .filter((st) => st.is_active || st.id === originalStream)
                  .map((st) => (
                    <MenuItem key={st.id} value={st.id}>
                      <StreamChip name={st.is_active ? st.name : `${st.name} (inactive)`} color={st.color} />
                    </MenuItem>
                  ))}
                <MenuItem value={ADD_STREAM} sx={{ color: 'primary.main' }}>
                  + Add new stream
                </MenuItem>
              </TextField>
              {editId && originalStream && form.stream !== originalStream && (
                <Alert severity="info">
                  Existing works keep their current stream. Only new works will use the new stream.
                </Alert>
              )}
              <TextField
                label="Name"
                value={form.name}
                onChange={(e) => setForm((p) => ({ ...p, name: e.target.value }))}
                fullWidth
              />
              <TextField
                label="Description"
                value={form.description}
                onChange={(e) => setForm((p) => ({ ...p, description: e.target.value }))}
                fullWidth
                multiline
                minRows={2}
              />
              <TextField
                select
                label="Default material"
                value={form.default_material}
                onChange={(e) => setForm((p) => ({ ...p, default_material: e.target.value }))}
                fullWidth
              >
                <MenuItem value="">No material</MenuItem>
                {materials.map((material) => (
                  <MenuItem key={material.id} value={material.id}>
                    {material.name} ({material.current_stock} {material.unit})
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Unit rate"
                type="number"
                inputProps={{ min: 0, step: 0.01 }}
                value={form.unit_rate}
                onChange={(e) => setForm((p) => ({ ...p, unit_rate: e.target.value }))}
                fullWidth
              />
              <TextField
                select
                label="Pricing unit"
                value={form.pricing_unit}
                onChange={(e) => setForm((p) => ({ ...p, pricing_unit: e.target.value }))}
                fullWidth
              >
                <MenuItem value="pages">Pages</MenuItem>
                <MenuItem value="pieces">Pieces</MenuItem>
                <MenuItem value="sq_ft">Square feet</MenuItem>
                <MenuItem value="flat">Flat rate</MenuItem>
              </TextField>
              <TextField
                label="Color (hex)"
                value={form.color}
                onChange={(e) => setForm((p) => ({ ...p, color: e.target.value }))}
                fullWidth
              />
              <TextField
                label="SMS on completion"
                select
                value={form.send_completion_notification ? 'yes' : 'no'}
                onChange={(e) =>
                  setForm((p) => ({ ...p, send_completion_notification: e.target.value === 'yes' }))
                }
                fullWidth
                SelectProps={{ native: true }}
              >
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </TextField>
              <TextField
                label="Require customer information"
                select
                value={form.requires_customer_info ? 'yes' : 'no'}
                onChange={(e) =>
                  setForm((p) => ({ ...p, requires_customer_info: e.target.value === 'yes' }))
                }
                fullWidth
                SelectProps={{ native: true }}
                helperText="Require a customer name and phone number for this category."
              >
                <option value="no">No</option>
                <option value="yes">Yes</option>
              </TextField>
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <LoadingButton variant="contained" loading={saving} disabled={!form.stream} onClick={handleSave}>
              Save
            </LoadingButton>
          </DialogActions>
        </Dialog>
        <StreamFormDialog
          open={streamDialogOpen}
          stream={null}
          onClose={() => setStreamDialogOpen(false)}
          onSaved={async (created) => {
            await reloadStreams();
            setForm((p) => ({ ...p, stream: created.id }));
            setStreamDialogOpen(false);
          }}
        />
      </Container>
    </>
  );
}

