import { Helmet } from 'react-helmet-async';
import { useMemo, useState, useEffect, useCallback } from 'react';

import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import MenuItem from '@mui/material/MenuItem';
import Container from '@mui/material/Container';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import LoadingButton from '@mui/lab/LoadingButton';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';

import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';

import { isAdmin } from 'src/utils/roles';
import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { CONFIG } from 'src/config-global';
import { ListRow, ListRows } from 'src/components/list-row';

import { useToast } from 'src/components/toast';
import { StatusChip } from 'src/components/status-chip';

import { useAuthContext } from 'src/auth/hooks';

// ----------------------------------------------------------------------
// One restock screen backed by two existing flows:
//  - Stock adjustment requests (new requests are created here; approve adds stock).
//  - Procurements (older/admin records; "approve" maps to mark delivered, "reject" to cancel).

const metadata = { title: `Restock | Dashboard - ${CONFIG.appName}` };

const STATUS_FILTERS = [
  { value: 'pending', label: 'Pending' },
  { value: 'approved', label: 'Approved / delivered' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
];

// Collapse both backends' statuses onto pending / approved / rejected.
const normalizeStatus = (status) => {
  if (status === 'delivered') return 'approved';
  if (status === 'cancelled') return 'rejected';
  return status;
};

const emptyForm = { material: '', quantity: '', reason: '', unit_cost: '' };

const formatMoney = (value) =>
  value === null || value === undefined || value === ''
    ? '-'
    : Number(value).toLocaleString(undefined, {
        minimumFractionDigits: 2,
        maximumFractionDigits: 2,
      });

export default function RestockPage() {
  const toast = useToast();
  const { user } = useAuthContext();
  const admin = isAdmin(user?.role);

  const [adjustments, setAdjustments] = useState([]);
  const [procurements, setProcurements] = useState([]);
  const [materials, setMaterials] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [statusFilter, setStatusFilter] = useState('pending');

  const [open, setOpen] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [actingKey, setActingKey] = useState(null);

  const [rejectRow, setRejectRow] = useState(null);
  const [rejectReason, setRejectReason] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [aRes, pRes, mRes] = await Promise.all([
        axios.get(endpoints.services.pendingStockAdjustments),
        // Procurements are admin-managed; staff only see their own restock requests.
        admin ? axios.get(endpoints.services.procurements) : Promise.resolve({ data: [] }),
        axios.get(endpoints.services.materials),
      ]);
      setAdjustments(normalizeListResponse(aRes.data));
      setProcurements(normalizeListResponse(pRes.data));
      setMaterials(normalizeListResponse(mRes.data));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [admin]);

  useEffect(() => {
    load();
  }, [load]);

  useRealtimeUpdate(load, ['pendingstockadjustment', 'procurement', 'material']);

  const rows = useMemo(() => {
    const fromAdjustments = adjustments.map((r) => ({
      key: `adj-${r.id}`,
      id: r.id,
      source: 'adjustment',
      material: `${r.material_name_display || r.material_name || '-'}${r.material_unit_display ? ` (${r.material_unit_display})` : ''}`,
      quantity: r.quantity,
      unitCost: r.unit_cost,
      reason: r.reason,
      rejectionReason: r.rejection_reason,
      status: r.status,
      requestedBy: r.submitted_by_name || '-',
      createdAt: r.submitted_at,
    }));
    const fromProcurements = procurements.map((r) => ({
      key: `proc-${r.id}`,
      id: r.id,
      source: 'procurement',
      material: `${r.material_name || '-'}${r.material_unit ? ` (${r.material_unit})` : ''}`,
      quantity: r.quantity_ordered,
      unitCost: r.unit_cost,
      reason: 'Procurement order',
      rejectionReason: r.cancellation_reason,
      status: r.status,
      requestedBy: r.created_by_name || '-',
      createdAt: r.created_at,
    }));
    return [...fromAdjustments, ...fromProcurements]
      .filter((r) => statusFilter === 'all' || normalizeStatus(r.status) === statusFilter)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
  }, [adjustments, procurements, statusFilter]);

  const handleCreate = async () => {
    if (!form.material || !form.quantity || !form.reason.trim()) {
      setError('Material, quantity and reason are required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await axios.post(endpoints.services.pendingStockAdjustments, {
        adjustment_type: 'stock_addition',
        material: Number(form.material),
        quantity: Number(form.quantity),
        reason: form.reason.trim(),
        ...(form.unit_cost !== '' ? { unit_cost: form.unit_cost } : {}),
      });
      setOpen(false);
      setForm(emptyForm);
      toast.success('Restock request submitted.');
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const handleApprove = async (row) => {
    setActingKey(row.key);
    setError('');
    try {
      if (row.source === 'procurement') {
        await axios.post(endpoints.services.procurementMarkDelivered(row.id), {});
      } else {
        await axios.post(endpoints.services.pendingStockApprove(row.id));
      }
      toast.success('Request approved and stock updated.');
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setActingKey(null);
    }
  };

  const handleReject = async () => {
    if (!rejectRow) return;
    if (!rejectReason.trim()) {
      setError('A rejection reason is required.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const url =
        rejectRow.source === 'procurement'
          ? endpoints.services.procurementCancel(rejectRow.id)
          : endpoints.services.pendingStockReject(rejectRow.id);
      await axios.post(url, { rejection_reason: rejectReason.trim() });
      setRejectRow(null);
      setRejectReason('');
      toast.success('Request rejected.');
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setSaving(false);
    }
  };

  const colSpan = admin ? 8 : 7;

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="lg">
        <Stack
          direction={{ xs: 'column', sm: 'row' }}
          justifyContent="space-between"
          alignItems={{ sm: 'center' }}
          spacing={2}
          sx={{ mb: 2 }}
        >
          <Typography variant="h4">Restock</Typography>
          <Stack direction="row" spacing={1}>
            <TextField
              select
              size="small"
              label="Status"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              sx={{ minWidth: 200 }}
            >
              {STATUS_FILTERS.map((opt) => (
                <MenuItem key={opt.value} value={opt.value}>
                  {opt.label}
                </MenuItem>
              ))}
            </TextField>
            <Button variant="contained" onClick={() => setOpen(true)}>
              Request restock
            </Button>
          </Stack>
        </Stack>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }} onClose={() => setError('')}>
            {error}
          </Alert>
        )}

        <ListRows
          loading={loading}
          items={rows}
          emptyIcon="solar:box-bold-duotone"
          emptyTitle="No restock requests"
          emptyDescription="Request a restock when a material runs low."
          emptyAction={
            <Button variant="contained" color="primary" onClick={() => setOpen(true)}>
              Request restock
            </Button>
          }
        >
          {rows.map((r) => (
            <ListRow
              key={r.key}
              title={`${r.material} · ${r.quantity}`}
              subtitle={r.rejectionReason ? `${r.reason} · Rejected: ${r.rejectionReason}` : r.reason}
              meta={`${r.requestedBy || 'Unknown'} · ${r.createdAt ? new Date(r.createdAt).toLocaleString() : '-'}`}
              chips={<StatusChip kind="request" status={r.status} />}
              amount={formatMoney(r.unitCost)}
              amountCaption="Unit cost"
              extra={
                admin &&
                r.status === 'pending' && (
                  <Stack direction="row" spacing={1}>
                    <LoadingButton
                      size="small"
                      variant="contained"
                      loading={actingKey === r.key}
                      onClick={() => handleApprove(r)}
                    >
                      Approve
                    </LoadingButton>
                    <Button
                      size="small"
                      color="error"
                      onClick={() => {
                        setRejectRow(r);
                        setRejectReason('');
                      }}
                    >
                      Reject
                    </Button>
                  </Stack>
                )
              }
            />
          ))}
        </ListRows>

        <Dialog open={open} onClose={() => setOpen(false)} maxWidth="sm" fullWidth>
          <DialogTitle>Request restock</DialogTitle>
          <DialogContent sx={{ pt: 2 }}>
            <Stack spacing={2} sx={{ pt: 1 }}>
              <TextField
                select
                label="Material"
                value={form.material}
                onChange={(e) => setForm((p) => ({ ...p, material: e.target.value }))}
                fullWidth
              >
                <MenuItem value="">
                  <em>Select</em>
                </MenuItem>
                {materials.map((m) => (
                  <MenuItem key={m.id} value={m.id}>
                    {m.name} ({m.unit})
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Quantity"
                type="number"
                inputProps={{ min: 1 }}
                value={form.quantity}
                onChange={(e) => setForm((p) => ({ ...p, quantity: e.target.value }))}
                fullWidth
              />
              <TextField
                label="Reason"
                value={form.reason}
                onChange={(e) => setForm((p) => ({ ...p, reason: e.target.value }))}
                fullWidth
                multiline
                minRows={2}
              />
              <TextField
                label="Unit cost (optional)"
                type="number"
                inputProps={{ min: 0, step: 0.01 }}
                value={form.unit_cost}
                onChange={(e) => setForm((p) => ({ ...p, unit_cost: e.target.value }))}
                fullWidth
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <LoadingButton variant="contained" loading={saving} onClick={handleCreate}>
              Submit
            </LoadingButton>
          </DialogActions>
        </Dialog>

        <Dialog open={!!rejectRow} onClose={() => setRejectRow(null)} maxWidth="xs" fullWidth>
          <DialogTitle>Reject request</DialogTitle>
          <DialogContent sx={{ pt: 2 }}>
            <TextField
              label="Rejection reason"
              required
              value={rejectReason}
              onChange={(e) => setRejectReason(e.target.value)}
              fullWidth
              multiline
              minRows={2}
              sx={{ mt: 1 }}
            />
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setRejectRow(null)}>Cancel</Button>
            <LoadingButton
              color="error"
              variant="contained"
              loading={saving}
              disabled={!rejectReason.trim()}
              onClick={handleReject}
            >
              Reject
            </LoadingButton>
          </DialogActions>
        </Dialog>
      </Container>
    </>
  );
}
