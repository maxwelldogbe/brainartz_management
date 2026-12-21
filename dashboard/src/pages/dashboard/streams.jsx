import { useState } from 'react';
import { Helmet } from 'react-helmet-async';

import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Container from '@mui/material/Container';
import Typography from '@mui/material/Typography';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';

import { CONFIG } from 'src/config-global';

import { ListRow, ListRows } from 'src/components/list-row';

import { useToast } from 'src/components/toast';
import { StatusChip } from 'src/components/status-chip';
import { StreamChip, useStreams, StreamFormDialog } from 'src/components/stream';

// ----------------------------------------------------------------------

const metadata = { title: `Streams | Dashboard - ${CONFIG.appName}` };

export default function StreamsPage() {
  const toast = useToast();
  const { streams, loading, reload } = useStreams();
  const [error, setError] = useState('');
  const [dialog, setDialog] = useState({ open: false, stream: null });

  const toggleActive = async (stream) => {
    setError('');
    try {
      await axios.patch(endpoints.services.stream(stream.id), { is_active: !stream.is_active });
      toast.success(`${stream.name} ${stream.is_active ? 'deactivated' : 'activated'}`);
      await reload();
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  const remove = async (stream) => {
    setError('');
    try {
      await axios.delete(endpoints.services.stream(stream.id));
      toast.success(`${stream.name} deleted`);
      await reload();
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
        <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 1 }}>
          <Typography variant="h4">Streams</Typography>
          <Button variant="contained" onClick={() => setDialog({ open: true, stream: null })}>
            Add stream
          </Button>
        </Stack>
        <Typography variant="body2" sx={{ color: 'text.secondary', mb: 3 }}>
          Business lines. Each job category belongs to one stream, and new works take their category&apos;s
          stream. Materials are shared by all streams.
        </Typography>

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <ListRows
          loading={loading}
          items={streams}
          emptyIcon="solar:layers-bold-duotone"
          emptyTitle="No streams yet"
        >
          {streams.map((s) => (
            <ListRow
              key={s.id}
              accent={s.color || undefined}
              title={s.name}
              meta={`Display order ${s.display_order} · ${s.categories_count} ${
                s.categories_count === 1 ? 'category' : 'categories'
              }`}
              chips={
                <>
                  <StreamChip name={s.name} color={s.color} />
                  <StatusChip kind="active" status={!!s.is_active} />
                </>
              }
              actions={[
                { label: 'Edit', icon: 'solar:pen-bold', onClick: () => setDialog({ open: true, stream: s }) },
                {
                  label: s.is_active ? 'Deactivate' : 'Activate',
                  icon: s.is_active ? 'solar:eye-closed-bold' : 'solar:eye-bold',
                  onClick: () => toggleActive(s),
                },
                {
                  label: 'Delete',
                  icon: 'solar:trash-bin-trash-bold-duotone',
                  color: 'error',
                  hidden: s.has_records,
                  onClick: () => remove(s),
                },
              ]}
            />
          ))}
        </ListRows>
        <Typography variant="caption" component="div" sx={{ mt: 1.5, color: 'text.secondary' }}>
          Streams with categories or records can only be deactivated. Deactivated streams stay in history and
          reports but cannot be chosen for new categories or expenses.
        </Typography>

        <StreamFormDialog
          open={dialog.open}
          stream={dialog.stream}
          onClose={() => setDialog({ open: false, stream: null })}
          onSaved={async (saved) => {
            toast.success(`${saved.name} saved`);
            setDialog({ open: false, stream: null });
            await reload();
          }}
        />
      </Container>
    </>
  );
}
