import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Stack from '@mui/material/Stack';
import TableRow from '@mui/material/TableRow';
import Skeleton from '@mui/material/Skeleton';
import TableCell from '@mui/material/TableCell';

// ----------------------------------------------------------------------
// Loading placeholders, so screens never sit blank while data loads.

/** Skeleton rows for a <TableBody>. */
export function TableSkeleton({ rows = 5, columns = 5 }) {
  return Array.from({ length: rows }).map((_, r) => (
    <TableRow key={r}>
      {Array.from({ length: columns }).map((__, c) => (
        <TableCell key={c}>
          <Skeleton variant="text" width={c === 0 ? '70%' : '50%'} />
        </TableCell>
      ))}
    </TableRow>
  ));
}

/** Skeleton for a stack of row cards (Works, Payments). */
export function CardRowsSkeleton({ rows = 4 }) {
  return (
    <Stack spacing={1.5}>
      {Array.from({ length: rows }).map((_, i) => (
        <Card key={i} sx={{ p: 2 }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Box sx={{ flexGrow: 1 }}>
              <Skeleton variant="text" width="40%" />
              <Skeleton variant="text" width="25%" />
            </Box>
            <Skeleton variant="rounded" width={72} height={24} />
            <Skeleton variant="rounded" width={30} height={30} />
          </Stack>
        </Card>
      ))}
    </Stack>
  );
}

/** Skeleton for a grid of stat cards (Overview). */
export function StatCardsSkeleton({ count = 4 }) {
  return (
    <Box
      sx={{
        display: 'grid',
        gap: 2,
        gridTemplateColumns: { xs: '1fr', sm: 'repeat(2, 1fr)', md: `repeat(${count}, 1fr)` },
      }}
    >
      {Array.from({ length: count }).map((_, i) => (
        <Card key={i} sx={{ p: 2.5 }}>
          <Stack direction="row" spacing={2} alignItems="center">
            <Skeleton variant="rounded" width={44} height={44} />
            <Box sx={{ flexGrow: 1 }}>
              <Skeleton variant="text" width="50%" height={32} />
              <Skeleton variant="text" width="70%" />
            </Box>
          </Stack>
        </Card>
      ))}
    </Box>
  );
}
