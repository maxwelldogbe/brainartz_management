import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { Iconify } from 'src/components/iconify';

// ----------------------------------------------------------------------
// Friendly empty state: an icon, a short message and at most one primary action.

export function EmptyState({ icon = 'solar:inbox-line-bold-duotone', title, description, action, sx }) {
  return (
    <Stack alignItems="center" justifyContent="center" spacing={1} sx={{ py: 6, px: 2, textAlign: 'center', ...sx }}>
      <Iconify icon={icon} width={40} sx={{ color: 'text.disabled', mb: 0.5 }} />
      {title && <Typography variant="subtitle2">{title}</Typography>}
      {description && (
        <Typography variant="caption" sx={{ color: 'text.secondary', maxWidth: 360 }}>
          {description}
        </Typography>
      )}
      {action && <Stack sx={{ pt: 1 }}>{action}</Stack>}
    </Stack>
  );
}
