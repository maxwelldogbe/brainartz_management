import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { TOKENS } from 'src/theme/tokens';
import { varAlpha } from 'src/theme/styles';

import { Iconify } from 'src/components/iconify';

// ----------------------------------------------------------------------
// Overview stat: icon, number (24-28px) and label, with an optional caption.

export function StatCard({ icon, value, label, caption, color = 'primary', sx }) {
  return (
    <Card
      sx={{
        p: { xs: `${TOKENS.card.padMobile}px`, md: '20px' },
        transition: (theme) =>
          theme.transitions.create(['background-color'], { duration: TOKENS.motion.base }),
        '&:hover': { bgcolor: 'action.hover' },
        ...sx,
      }}
    >
      <Stack direction="row" spacing={2} alignItems="center">
        <Box
          sx={{
            width: 44,
            height: 44,
            flexShrink: 0,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            borderRadius: `${TOKENS.radius}px`,
            color: `${color}.main`,
            bgcolor: (theme) => varAlpha(theme.vars.palette[color].mainChannel, 0.12),
          }}
        >
          <Iconify icon={icon} width={24} />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography
            component="div"
            sx={{
              fontWeight: 700,
              lineHeight: 1.2,
              fontSize: { xs: TOKENS.font.statNumber.xs, md: TOKENS.font.statNumber.md },
            }}
          >
            {value ?? '—'}
          </Typography>
          <Typography variant="body2" sx={{ color: 'text.secondary' }} noWrap>
            {label}
          </Typography>
          {caption && (
            <Typography variant="caption" sx={{ color: 'text.disabled' }} noWrap component="div">
              {caption}
            </Typography>
          )}
        </Box>
      </Stack>
    </Card>
  );
}
