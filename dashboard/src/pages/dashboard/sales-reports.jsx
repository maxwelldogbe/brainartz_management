import { Helmet } from 'react-helmet-async';
import { useCallback, useEffect, useState } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Table from '@mui/material/Table';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import TableRow from '@mui/material/TableRow';
import Container from '@mui/material/Container';
import TableBody from '@mui/material/TableBody';
import TableCell from '@mui/material/TableCell';
import TableHead from '@mui/material/TableHead';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import CardHeader from '@mui/material/CardHeader';
import CardContent from '@mui/material/CardContent';
import DialogTitle from '@mui/material/DialogTitle';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import MenuItem from '@mui/material/MenuItem';
import LoadingButton from '@mui/lab/LoadingButton';

import dayjs from 'dayjs';

import { useAuthContext } from 'src/auth/hooks';
import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';
import { isAdmin } from 'src/utils/roles';

import { CONFIG } from 'src/config-global';
import { ListRow, ListRows } from 'src/components/list-row';
import { StreamChip, useStreams } from 'src/components/stream';

// ----------------------------------------------------------------------

const metadata = { title: `Sales reports | Dashboard - ${CONFIG.appName}` };

const EXPENSE_CATEGORIES = [
  { value: 'office_supplies', label: 'Office supplies' },
  { value: 'transport', label: 'Transport' },
  { value: 'meals', label: 'Meals' },
  { value: 'utilities', label: 'Utilities' },
  { value: 'maintenance', label: 'Maintenance' },
  { value: 'marketing', label: 'Marketing' },
  { value: 'other', label: 'Other' },
];

const SHARED = 'shared';
const money = (value) => Number(value || 0).toFixed(2);
const EMPTY_EXPENSE = { description: '', amount: '', category: 'other', receipt_number: '', stream: '' };

function getReportStatusMeta(report) {
  const status = report.approval_status || (report.is_submitted ? 'approved' : 'draft');
  if (status === 'pending_approval') {
    return { label: 'Pending approval', color: 'warning' };
  }
  if (status === 'approved') {
    return { label: 'Approved', color: 'success' };
  }
  return { label: 'Draft', color: 'default' };
}

export default function SalesReportsPage() {
  const { user } = useAuthContext();
  const admin = isAdmin(user?.role);
  const [reports, setReports] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [newDate, setNewDate] = useState(dayjs().format('YYYY-MM-DD'));
  const [creating, setCreating] = useState(false);

  const [detail, setDetail] = useState(null);
  const [expenseOpen, setExpenseOpen] = useState(false);
  // No default stream: staff must choose a stream or Shared so expenses are never mis-tagged.
  const [expenseForm, setExpenseForm] = useState(EMPTY_EXPENSE);
  const { activeStreams } = useStreams();
  const [expenseSaving, setExpenseSaving] = useState(false);
  const detailStatusMeta = detail ? getReportStatusMeta(detail) : null;

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const [listRes, sumRes] = await Promise.all([
        axios.get(endpoints.services.salesReports),
        axios.get(endpoints.services.salesReportSummary),
      ]);
      setReports(normalizeListResponse(listRes.data));
      setSummary(sumRes.data);
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const openDetail = async (row) => {
    setError('');
    try {
      const res = await axios.get(endpoints.services.salesReport(row.id));
      setDetail(res.data);
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  const handleCreate = async () => {
    setCreating(true);
    setError('');
    try {
      await axios.post(endpoints.services.salesReports, { date: newDate });
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setCreating(false);
    }
  };

  const runAction = async (reportId, path) => {
    setError('');
    try {
      const res = await axios.post(path);
      setDetail(res.data);
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  const handleAddExpense = async () => {
    if (!detail?.id) return;
    setExpenseSaving(true);
    setError('');
    try {
      await axios.post(endpoints.services.dailyExpenses, {
        report_id: detail.id,
        description: expenseForm.description,
        amount: expenseForm.amount,
        category: expenseForm.category,
        receipt_number: expenseForm.receipt_number || '',
        stream: expenseForm.stream,
      });
      setExpenseOpen(false);
      setExpenseForm(EMPTY_EXPENSE);
      await openDetail({ id: detail.id });
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setExpenseSaving(false);
    }
  };

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="xl">
        <Typography variant="h4" sx={{ mb: 2 }}>
          Sales reports
        </Typography>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        {summary && (
          <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 3 }}>
            <Card sx={{ flex: 1 }}>
              <CardHeader title="Summary" />
              <CardContent>
                <Typography variant="body2">Total reports: {summary.total_reports}</Typography>
                <Typography variant="body2">
                  Pending approval: {summary.pending_approval_reports || 0}
                </Typography>
                <Typography variant="body2">Approved: {summary.approved_reports || 0}</Typography>
                <Typography variant="body2">Drafts: {summary.draft_reports}</Typography>
              </CardContent>
            </Card>
            <Card sx={{ flex: 1 }}>
              <CardHeader title="This month" />
              <CardContent>
                <Typography variant="body2">
                  Sales: {Number(summary.total_sales_this_month || 0).toFixed(2)}
                </Typography>
                <Typography variant="body2">
                  Payments: {Number(summary.total_revenue_this_month || 0).toFixed(2)}
                </Typography>
                <Typography variant="body2">
                  Expenses: {Number(summary.total_expenses_this_month || 0).toFixed(2)}
                </Typography>
              </CardContent>
            </Card>
            {(summary.by_stream_this_month || []).length > 0 && (
              <Card sx={{ flex: 2 }}>
                <CardHeader title="This month by stream" />
                <Table size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell>Stream</TableCell>
                      <TableCell align="right">Payments</TableCell>
                      <TableCell align="right">Expenses</TableCell>
                      <TableCell align="right">Net</TableCell>
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {summary.by_stream_this_month.map((row) => (
                      <TableRow key={row.stream}>
                        <TableCell>
                          <StreamChip name={row.stream_name} color={row.stream_color} />
                        </TableCell>
                        <TableCell align="right">{money(row.payments_received)}</TableCell>
                        <TableCell align="right">{money(row.expenses)}</TableCell>
                        <TableCell align="right">{money(row.net)}</TableCell>
                      </TableRow>
                    ))}
                    <TableRow>
                      <TableCell>
                        <StreamChip shared />
                      </TableCell>
                      <TableCell align="right">-</TableCell>
                      <TableCell align="right">{money(summary.shared_expenses_this_month)}</TableCell>
                      <TableCell align="right">{money(-Number(summary.shared_expenses_this_month || 0))}</TableCell>
                    </TableRow>
                  </TableBody>
                </Table>
              </Card>
            )}
          </Stack>
        )}

        <Card sx={{ p: 2, mb: 2 }}>
          <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2} alignItems={{ sm: 'center' }}>
            <TextField
              label="New report date"
              type="date"
              value={newDate}
              onChange={(e) => setNewDate(e.target.value)}
              InputLabelProps={{ shrink: true }}
            />
            <LoadingButton variant="contained" loading={creating} onClick={handleCreate}>
              Create report
            </LoadingButton>
          </Stack>
        </Card>

        <ListRows
          loading={loading}
          items={reports}
          emptyIcon="solar:chart-2-bold-duotone"
          emptyTitle="No sales reports yet"
          emptyDescription="Reports for each day will appear here."
        >
          {reports.map((r) => {
            const statusMeta = getReportStatusMeta(r);
            return (
              <ListRow
                key={r.id}
                onClick={() => openDetail(r)}
                title={dayjs(r.date).format('ddd, D MMM YYYY')}
                meta={`${r.generated_by_name || r.generated_by} · Payments ${money(r.total_payments_received)} · Expenses ${money(
                  r.total_expenses
                )}`}
                chips={<Chip size="small" variant="soft" color={statusMeta.color} label={statusMeta.label} />}
                amount={money(r.net_total)}
                amountCaption="Net"
                extra={
                  <Button size="small" onClick={() => openDetail(r)}>
                    Manage
                  </Button>
                }
              />
            );
          })}
        </ListRows>

        <Dialog open={!!detail} onClose={() => setDetail(null)} maxWidth="md" fullWidth>
          {detail && (
            <>
              <DialogTitle>
                Report {detail.date}{' '}
                <Chip sx={{ ml: 1 }} size="small" variant="soft" label={detailStatusMeta?.label} color={detailStatusMeta?.color} />
              </DialogTitle>
              <DialogContent dividers>
                <Stack spacing={2}>
                  <Stack direction={{ xs: 'column', sm: 'row' }} spacing={1}>
                    <Button
                      variant="outlined"
                      disabled={!detail.can_edit}
                      onClick={() => runAction(detail.id, endpoints.services.salesReportGenerateFromWorks(detail.id))}
                    >
                      Generate from payments
                    </Button>
                    <Button
                      variant="contained"
                      disabled={!detail.can_edit || detail.approval_status !== 'draft'}
                      onClick={() => runAction(detail.id, endpoints.services.salesReportSubmit(detail.id))}
                    >
                      Submit report
                    </Button>
                    {admin && detail.approval_status === 'pending_approval' && (
                      <Button
                        variant="contained"
                        color="success"
                        onClick={() => runAction(detail.id, endpoints.services.salesReportApprove(detail.id))}
                      >
                        Approve report
                      </Button>
                    )}
                    <Button variant="outlined" onClick={() => setExpenseOpen(true)} disabled={!detail.can_edit}>
                      Add expense
                    </Button>
                  </Stack>

                  {(detail.stream_sections || []).length === 0 && (
                    <Typography variant="body2" color="text.secondary">
                      No payments on this report yet. Use &quot;Generate from payments&quot;.
                    </Typography>
                  )}
                  {(detail.stream_sections || []).map((section) => (
                    <Card key={section.stream} variant="outlined">
                      <CardHeader
                        title={<StreamChip name={section.stream_name} color={section.stream_color} />}
                        subheader={`${section.total_works} works`}
                      />
                      <Table size="small">
                        <TableHead>
                          <TableRow>
                            <TableCell>Category</TableCell>
                            <TableCell align="right">Works</TableCell>
                            <TableCell align="right">Amount</TableCell>
                            <TableCell align="right">Paid</TableCell>
                          </TableRow>
                        </TableHead>
                        <TableBody>
                          {section.items.map((item) => (
                            <TableRow key={item.id}>
                              <TableCell>{item.category_name}</TableCell>
                              <TableCell align="right">{item.total_works}</TableCell>
                              <TableCell align="right">{money(item.total_amount)}</TableCell>
                              <TableCell align="right">{money(item.payments_received)}</TableCell>
                            </TableRow>
                          ))}
                          <TableRow>
                            <TableCell colSpan={3}>Payments received</TableCell>
                            <TableCell align="right">{money(section.payments_received)}</TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell colSpan={3}>{section.stream_name} expenses</TableCell>
                            <TableCell align="right">-{money(section.expenses_total)}</TableCell>
                          </TableRow>
                          <TableRow>
                            <TableCell colSpan={3} sx={{ fontWeight: 'fontWeightSemiBold' }}>
                              Net
                            </TableCell>
                            <TableCell align="right" sx={{ fontWeight: 'fontWeightSemiBold' }}>
                              {money(section.net)}
                            </TableCell>
                          </TableRow>
                        </TableBody>
                      </Table>
                    </Card>
                  ))}

                  <Card variant="outlined">
                    <CardHeader title={<StreamChip shared />} subheader="Expenses not tied to one stream" />
                    <CardContent sx={{ pt: 0 }}>
                      <Typography variant="body2">Shared expenses: {money(detail.shared_expenses_total)}</Typography>
                    </CardContent>
                  </Card>

                  <Card variant="outlined" sx={{ bgcolor: 'background.neutral' }}>
                    <CardHeader title="Combined" />
                    <CardContent sx={{ pt: 0 }}>
                      <Stack spacing={0.5}>
                        <Typography variant="body2">
                          Total payments received: {money(detail.total_payments_received)}
                        </Typography>
                        <Typography variant="body2">
                          Total expenses (streams + shared): {money(detail.total_expenses)}
                        </Typography>
                        <Typography variant="subtitle1">Combined net: {money(detail.net_total)}</Typography>
                      </Stack>
                    </CardContent>
                  </Card>

                  <Typography variant="subtitle2">Expenses</Typography>
                  <Table size="small">
                    <TableHead>
                      <TableRow>
                        <TableCell>Description</TableCell>
                        <TableCell>Stream</TableCell>
                        <TableCell>Category</TableCell>
                        <TableCell align="right">Amount</TableCell>
                      </TableRow>
                    </TableHead>
                    <TableBody>
                      {(detail.expenses || []).length === 0 && (
                        <TableRow>
                          <TableCell colSpan={4} sx={{ color: 'text.secondary' }}>
                            No expenses.
                          </TableCell>
                        </TableRow>
                      )}
                      {(detail.expenses || []).map((ex) => (
                        <TableRow key={ex.id}>
                          <TableCell>{ex.description}</TableCell>
                          <TableCell>
                            <StreamChip shared={ex.is_shared} name={ex.stream_name} color={ex.stream_color} />
                          </TableCell>
                          <TableCell>{ex.category}</TableCell>
                          <TableCell align="right">{money(ex.amount)}</TableCell>
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>

                  <Typography variant="subtitle2">Notes</Typography>
                  <Stack spacing={1}>
                    {(detail.notes || []).length === 0 && (
                      <Typography variant="body2" color="text.secondary">
                        No notes.
                      </Typography>
                    )}
                    {(detail.notes || []).map((n) => (
                      <Box key={n.id} sx={{ p: 1, borderRadius: 1, bgcolor: 'background.neutral' }}>
                        <Typography variant="caption" color="text.secondary">
                          {n.added_by_name || n.added_by} · {n.created_at}
                        </Typography>
                        <Typography variant="body2">{n.note}</Typography>
                      </Box>
                    ))}
                  </Stack>
                </Stack>
              </DialogContent>
              <DialogActions>
                <Button onClick={() => setDetail(null)}>Close</Button>
              </DialogActions>
            </>
          )}
        </Dialog>

        <Dialog open={expenseOpen} onClose={() => setExpenseOpen(false)}>
          <DialogTitle>Add expense</DialogTitle>
          <DialogContent sx={{ pt: 2, minWidth: 320 }}>
            <Stack spacing={2}>
              <TextField
                select
                required
                label="Stream"
                value={expenseForm.stream}
                onChange={(e) => setExpenseForm((p) => ({ ...p, stream: e.target.value }))}
                helperText="Which business line is this expense for? Choose Shared if it covers all."
                fullWidth
              >
                {activeStreams.map((st) => (
                  <MenuItem key={st.id} value={st.id}>
                    <StreamChip name={st.name} color={st.color} />
                  </MenuItem>
                ))}
                <MenuItem value={SHARED}>
                  <StreamChip shared />
                </MenuItem>
              </TextField>
              <TextField
                label="Description"
                value={expenseForm.description}
                onChange={(e) => setExpenseForm((p) => ({ ...p, description: e.target.value }))}
                fullWidth
              />
              <TextField
                label="Amount"
                type="number"
                value={expenseForm.amount}
                onChange={(e) => setExpenseForm((p) => ({ ...p, amount: e.target.value }))}
                fullWidth
              />
              <TextField
                select
                label="Category"
                value={expenseForm.category}
                onChange={(e) => setExpenseForm((p) => ({ ...p, category: e.target.value }))}
                fullWidth
              >
                {EXPENSE_CATEGORIES.map((c) => (
                  <MenuItem key={c.value} value={c.value}>
                    {c.label}
                  </MenuItem>
                ))}
              </TextField>
              <TextField
                label="Receipt # (optional)"
                value={expenseForm.receipt_number}
                onChange={(e) => setExpenseForm((p) => ({ ...p, receipt_number: e.target.value }))}
                fullWidth
              />
            </Stack>
          </DialogContent>
          <DialogActions>
            <Button onClick={() => setExpenseOpen(false)}>Cancel</Button>
            <LoadingButton
              loading={expenseSaving}
              variant="contained"
              disabled={!expenseForm.stream}
              onClick={handleAddExpense}
            >
              Save
            </LoadingButton>
          </DialogActions>
        </Dialog>
      </Container>
    </>
  );
}
