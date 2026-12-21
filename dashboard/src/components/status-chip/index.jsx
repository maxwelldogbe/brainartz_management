import Chip from '@mui/material/Chip';

// ----------------------------------------------------------------------
// One status vocabulary for the whole dashboard. Compact (24px / 12px) via the
// theme's small chip size. Colors come from the template palette only.

const STATUS = {
  work: {
    in_progress: { label: 'In progress', color: 'warning' },
    completed: { label: 'Completed', color: 'success' },
    overdue: { label: 'Overdue', color: 'error' },
  },
  payment: {
    paid: { label: 'Paid', color: 'success' },
    partly_paid: { label: 'Partly paid', color: 'info' },
    unpaid: { label: 'Unpaid', color: 'default' },
    credit: { label: 'Credit', color: 'warning' },
  },
  credit: {
    pending: { label: 'Pending', color: 'warning' },
    partly_paid: { label: 'Partly paid', color: 'info' },
    cleared: { label: 'Cleared', color: 'success' },
  },
  stock: {
    ok: { label: 'OK', color: 'success' },
    low: { label: 'Low', color: 'error' },
  },
  request: {
    pending: { label: 'Pending', color: 'warning' },
    approved: { label: 'Approved', color: 'success' },
    delivered: { label: 'Delivered', color: 'success' },
    rejected: { label: 'Rejected', color: 'error' },
    cancelled: { label: 'Rejected', color: 'error' },
  },
  report: {
    draft: { label: 'Draft', color: 'default' },
    pending_approval: { label: 'Pending approval', color: 'warning' },
    approved: { label: 'Approved', color: 'success' },
  },
  active: {
    true: { label: 'Active', color: 'success' },
    false: { label: 'Inactive', color: 'default' },
  },
};

/** Payment state of a work, from the fields WorkSerializer already returns. */
export function workPaymentStatus(work) {
  if (work?.is_fully_paid) return 'paid';
  if (work?.is_credit) return 'credit';
  if (Number(work?.total_payments || 0) > 0) return 'partly_paid';
  return 'unpaid';
}

export function StatusChip({ kind, status, label, sx, ...other }) {
  const preset = STATUS[kind]?.[String(status)] || { label: String(status ?? '-'), color: 'default' };
  return (
    <Chip
      size="small"
      variant="soft"
      color={preset.color}
      label={label ?? preset.label}
      sx={sx}
      {...other}
    />
  );
}

/** Small tag tinted with a job category's display color. */
export function CategoryTag({ name, color, sx }) {
  if (!name) return null;
  return (
    <Chip
      size="small"
      variant="outlined"
      label={name}
      sx={{
        borderColor: color || 'divider',
        color: 'text.primary',
        '&::before': {
          content: '""',
          width: 8,
          height: 8,
          ml: 1,
          borderRadius: '50%',
          bgcolor: color || 'text.disabled',
        },
        ...sx,
      }}
    />
  );
}
