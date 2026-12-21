import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Stack from '@mui/material/Stack';
import Typography from '@mui/material/Typography';

import { TOKENS } from 'src/theme/tokens';

import { EmptyState } from 'src/components/empty-state';
import { RowActions } from 'src/components/row-actions';
import { CardRowsSkeleton } from 'src/components/list-skeleton';

// ----------------------------------------------------------------------
// The card-row list used by Works and Payments, shared by every list screen:
// left = title / details / meta, middle = chips, right = amount + row actions.
// Wraps on phones instead of scrolling sideways.

export function ListRow({
  title,
  subtitle,
  meta,
  chips,
  amount,
  amountCaption,
  actions,
  inlineActions = 1,
  extra,
  accent,
  onClick,
  sx,
}) {
  const hasRight = amount != null || amountCaption || extra || (actions && actions.length > 0);
  return (
    <Card
      onClick={onClick}
      sx={{
        px: { xs: 2, md: 2.5 },
        py: 1.5,
        ...(accent && { borderLeft: '4px solid', borderLeftColor: accent }),
        ...(onClick && { cursor: 'pointer' }),
        transition: (theme) => theme.transitions.create(['background-color'], { duration: TOKENS.motion.fast }),
        '&:hover': { bgcolor: 'action.hover' },
        ...sx,
      }}
    >
      <Stack direction={{ xs: 'column', md: 'row' }} spacing={{ xs: 1, md: 2 }} alignItems={{ md: 'center' }}>
        <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
          <Typography variant="subtitle2" noWrap>
            {title}
          </Typography>
          {subtitle && (
            <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }} noWrap>
              {subtitle}
            </Typography>
          )}
          {meta && (
            <Typography variant="caption" component="div" sx={{ color: 'text.disabled' }} noWrap>
              {meta}
            </Typography>
          )}
        </Box>

        {chips && (
          <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
            {chips}
          </Stack>
        )}

        {hasRight && (
          <Stack
            direction="row"
            spacing={1}
            alignItems="center"
            justifyContent={{ xs: 'space-between', md: 'flex-end' }}
            sx={{ flexShrink: 0, minWidth: { md: 180 } }}
            onClick={(e) => onClick && e.stopPropagation()}
          >
            {(amount != null || amountCaption) && (
              <Box sx={{ textAlign: { md: 'right' } }}>
                {amount != null && <Typography variant="subtitle2">{amount}</Typography>}
                {amountCaption && (
                  <Typography variant="caption" sx={{ color: 'text.secondary' }}>
                    {amountCaption}
                  </Typography>
                )}
              </Box>
            )}
            {extra}
            {actions && actions.length > 0 && <RowActions actions={actions} inline={inlineActions} />}
          </Stack>
        )}
      </Stack>
    </Card>
  );
}

/** Loading skeleton, empty state and the stacked rows, in one place. */
export function ListRows({ loading, items, emptyIcon, emptyTitle, emptyDescription, emptyAction, children }) {
  if (loading && (!items || items.length === 0)) return <CardRowsSkeleton />;
  if (!items || items.length === 0) {
    return (
      <Card>
        <EmptyState icon={emptyIcon} title={emptyTitle} description={emptyDescription} action={emptyAction} />
      </Card>
    );
  }
  return <Stack spacing={1.5}>{children}</Stack>;
}
