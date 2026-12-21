import { Helmet } from 'react-helmet-async';
import { useSearchParams } from 'react-router-dom';
import { useState, useEffect, useCallback } from 'react';

import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import MenuItem from '@mui/material/MenuItem';
import Container from '@mui/material/Container';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { CONFIG } from 'src/config-global';
import { ListRow, ListRows } from 'src/components/list-row';
import { StreamChip, useStreams, ALL_STREAMS } from 'src/components/stream';

// ----------------------------------------------------------------------
// Admin-only stock history. Replaces the separate "Stock movements" and
// "Job materials" (material use by work) screens: job usage is a filter here
// and every job movement shows its related work.

const metadata = { title: `Inventory history | Dashboard - ${CONFIG.appName}` };

const SOURCE_FILTERS = [
  { value: '', label: 'All sources' },
  { value: 'job', label: 'Used by work' },
  { value: 'procurement', label: 'Procurement' },
  { value: 'adjustment', label: 'Adjustment / restock' },
  { value: 'material_usage', label: 'Material pickup' },
];

const DIRECTION_FILTERS = [
  { value: '', label: 'In and out' },
  { value: 'inflow', label: 'Inflows' },
  { value: 'outflow', label: 'Outflows' },
];

export default function InventoryHistoryPage() {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [searchParams] = useSearchParams();
  const initialSource = searchParams.get('source');
  const [source, setSource] = useState(
    SOURCE_FILTERS.some((opt) => opt.value === initialSource) ? initialSource : ''
  );
  const [direction, setDirection] = useState('');
  const [stream, setStream] = useState(ALL_STREAMS);
  const { streams } = useStreams();
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const params = {};
      if (search) params.search = search;
      if (source) params.reference_type = source;
      if (direction) params.movement_type = direction;
      if (stream !== ALL_STREAMS) params.stream = stream;
      const res = await axios.get(endpoints.services.stockMovements, { params });
      setRows(normalizeListResponse(res.data));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [search, source, direction, stream]);

  useEffect(() => {
    const t = setTimeout(() => load(), 300);
    return () => clearTimeout(t);
  }, [load]);

  useRealtimeUpdate(load, ['stockmovement', 'material', 'jobmaterial']);

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="lg">
        <Typography variant="h4" sx={{ mb: 2 }}>
          Inventory history
        </Typography>

        <Stack direction={{ xs: 'column', md: 'row' }} spacing={2} sx={{ mb: 2 }}>
          <TextField
            label="Search material"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            fullWidth
          />
          <TextField
            select
            label="Source"
            value={source}
            onChange={(e) => setSource(e.target.value)}
            sx={{ minWidth: 200 }}
          >
            {SOURCE_FILTERS.map((opt) => (
              <MenuItem key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </MenuItem>
            ))}
          </TextField>
          <TextField
            select
            label="Direction"
            value={direction}
            onChange={(e) => setDirection(e.target.value)}
            sx={{ minWidth: 160 }}
          >
            {DIRECTION_FILTERS.map((opt) => (
              <MenuItem key={opt.value || 'all'} value={opt.value}>
                {opt.label}
              </MenuItem>
            ))}
          </TextField>
          {streams.length > 1 && (
            <TextField
              select
              label="Stream"
              value={stream}
              onChange={(e) => setStream(e.target.value)}
              helperText="Material used by works in this stream"
              sx={{ minWidth: 180 }}
            >
              <MenuItem value={ALL_STREAMS}>All streams</MenuItem>
              {streams.map((st) => (
                <MenuItem key={st.id} value={st.id}>
                  {st.is_active ? st.name : `${st.name} (inactive)`}
                </MenuItem>
              ))}
            </TextField>
          )}
        </Stack>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <ListRows
          loading={loading}
          items={rows}
          emptyIcon="solar:history-bold-duotone"
          emptyTitle="No stock movements found"
          emptyDescription="Try another material or filter."
        >
          {rows.map((r) => (
            <ListRow
              key={r.id}
              title={r.material_name}
              subtitle={[r.reference, r.related_work_title].filter(Boolean).join(' · ')}
              meta={[r.created_at ? new Date(r.created_at).toLocaleString() : null, r.note].filter(Boolean).join(' · ')}
              chips={
                <>
                  <Chip
                    size="small"
                    variant="soft"
                    color={r.movement_type === 'inflow' ? 'success' : 'warning'}
                    label={r.movement_type === 'inflow' ? 'In' : 'Out'}
                  />
                  {r.stream_name && <StreamChip name={r.stream_name} color={r.stream_color} />}
                </>
              }
              amount={`${r.movement_type === 'inflow' ? '+' : '-'}${r.quantity}`}
            />
          ))}
        </ListRows>
      </Container>
    </>
  );
}
