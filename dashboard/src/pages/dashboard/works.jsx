import { Helmet } from 'react-helmet-async';
import { useMemo, useState, useEffect } from 'react';

import Box from '@mui/material/Box';
import Card from '@mui/material/Card';
import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Stack from '@mui/material/Stack';
import Button from '@mui/material/Button';
import Tooltip from '@mui/material/Tooltip';
import Container from '@mui/material/Container';
import IconButton from '@mui/material/IconButton';
import Typography from '@mui/material/Typography';

import axios, { endpoints } from 'src/utils/axios';

import { CONFIG } from 'src/config-global';
import { TOKENS } from 'src/theme/tokens';

import { useToast } from 'src/components/toast';
import { Iconify } from 'src/components/iconify';
import { EmptyState } from 'src/components/empty-state';
import { RowActions } from 'src/components/row-actions';
import { CardRowsSkeleton } from 'src/components/list-skeleton';
import { StatusChip, CategoryTag, workPaymentStatus } from 'src/components/status-chip';
import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';
import { inStream, tabStreams, StreamChip, StreamTabs, useStreams, ALL_STREAMS } from 'src/components/stream';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import CreateWorkWizard from './CreateWorkWizard';

const metadata = { title: `Works | Dashboard - ${CONFIG.appName}` };

const formatCurrency = (value) =>
  Number(value || 0).toLocaleString(undefined, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export default function Page() {
  const toast = useToast();
  const [works, setWorks] = useState([]);
  const [loading, setLoading] = useState(true);
  const [openCreate, setOpenCreate] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const { streams } = useStreams();
  const [stream, setStream] = useState(ALL_STREAMS);

  const loadInitialData = async () => {
    setLoading(true);
    setErrorMsg('');
    try {
      const worksRes = await axios.get(`${endpoints.services.works}?type=daily`);
      setWorks(Array.isArray(worksRes.data) ? worksRes.data : []);
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadInitialData();
  }, []);

  useRealtimeUpdate(loadInitialData, ['work', 'payment']);

  // Active streams, plus inactive ones only if a work in this view uses them.
  const streamTabs = useMemo(() => tabStreams(streams, works.map((w) => w.stream)), [streams, works]);
  const visibleWorks = useMemo(() => works.filter((w) => inStream(stream, w.stream)), [works, stream]);
  const pendingCount = useMemo(() => visibleWorks.filter((item) => !item.completed).length, [visibleWorks]);
  const completedCount = useMemo(() => visibleWorks.filter((item) => item.completed).length, [visibleWorks]);

  const handleOpenCreate = () => {
    setErrorMsg('');
    setOpenCreate(true);
  };

  const handleCloseCreate = () => {
    setOpenCreate(false);
  };

  const handleMarkCompleted = async (workId) => {
    setErrorMsg('');
    try {
      await axios.post(endpoints.services.worksMarkCompleted(workId));
      toast.success('Work marked as completed');
      await loadInitialData();
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    }
  };

  const handleReopenWork = async (workId) => {
    setErrorMsg('');
    try {
      await axios.post(endpoints.services.worksReopen(workId));
      toast.success('Work reopened');
      await loadInitialData();
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    }
  };

  const handleDeleteWork = async (workId) => {
    setErrorMsg('');
    try {
      await axios.delete(`${endpoints.services.works}${workId}/`);
      toast.success('Work deleted');
      await loadInitialData();
    } catch (error) {
      setErrorMsg(extractErrorMessage(error));
    }
  };

  return (
    <>
      <Helmet>
        <title> {metadata.title}</title>
      </Helmet>

      <Container maxWidth={false}>
        <Stack spacing={3}>
          <Stack direction="row" spacing={2} justifyContent="space-between" alignItems="flex-start">
            <Box>
              <Typography variant="h4" sx={{ mb: 0.5 }}>
                Works
              </Typography>
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>
                Manage customer jobs and completion status.
              </Typography>
            </Box>

            <Stack direction="row" spacing={1} alignItems="center">
              <Tooltip title="Refresh">
                <IconButton onClick={loadInitialData} aria-label="Refresh">
                  <Iconify icon="solar:restart-bold-duotone" />
                </IconButton>
              </Tooltip>
              <Button
                startIcon={<Iconify icon="mingcute:add-line" />}
                variant="contained"
                color="primary"
                onClick={handleOpenCreate}
              >
                New work
              </Button>
            </Stack>
          </Stack>

          <StreamTabs streams={streamTabs} value={stream} onChange={setStream} />

          <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap>
            <Chip size="small" variant="soft" color="warning" label={`In progress: ${pendingCount}`} />
            <Chip size="small" variant="soft" color="success" label={`Completed: ${completedCount}`} />
            <Chip size="small" variant="soft" label={`Total: ${visibleWorks.length}`} />
          </Stack>

          {!!errorMsg && <Alert severity="error">{errorMsg}</Alert>}

          {loading && works.length === 0 && <CardRowsSkeleton />}

          {!loading && works.length === 0 && (
            <Card>
              <EmptyState
                icon="solar:clipboard-list-bold-duotone"
                title="No works for today yet"
                description="Create a work when a customer brings a job in."
                action={
                  <Button
                    variant="contained"
                    color="primary"
                    startIcon={<Iconify icon="mingcute:add-line" />}
                    onClick={handleOpenCreate}
                  >
                    New work
                  </Button>
                }
              />
            </Card>
          )}

          {works.length > 0 && visibleWorks.length === 0 && (
            <Card>
              <EmptyState
                icon="solar:clipboard-list-bold-duotone"
                title="No works in this stream today"
                description="Choose another stream or All."
              />
            </Card>
          )}

          {visibleWorks.length > 0 && (
            <Stack spacing={1.5}>
              {visibleWorks.map((work) => (
                <WorkRow
                  key={work.id}
                  work={work}
                  onComplete={() => handleMarkCompleted(work.id)}
                  onReopen={() => handleReopenWork(work.id)}
                  onDelete={() => handleDeleteWork(work.id)}
                />
              ))}
            </Stack>
          )}
        </Stack>
      </Container>

      <CreateWorkWizard
        open={openCreate}
        stream={stream}
        onClose={handleCloseCreate}
        onCreated={async () => {
          toast.success('Work created');
          await loadInitialData();
        }}
      />
    </>
  );
}

// ----------------------------------------------------------------------
// Comfortable row card. Wraps on phones instead of scrolling sideways; the
// category's display color is the left accent.

function WorkRow({ work, onComplete, onReopen, onDelete }) {
  return (
    <Card
      sx={{
        px: { xs: 2, md: 2.5 },
        py: 1.5,
        borderLeft: '4px solid',
        borderLeftColor: work.category_color || 'divider',
        transition: (theme) => theme.transitions.create(['background-color'], { duration: TOKENS.motion.fast }),
        '&:hover': { bgcolor: 'action.hover' },
      }}
    >
      <Stack
        direction={{ xs: 'column', md: 'row' }}
        spacing={{ xs: 1, md: 2 }}
        alignItems={{ md: 'center' }}
      >
        <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
          <Typography variant="subtitle2" noWrap>
            {work.title}
          </Typography>
          {work.description && (
            <Typography variant="caption" component="div" sx={{ color: 'text.secondary' }} noWrap>
              {work.description}
            </Typography>
          )}
          <Typography variant="caption" component="div" sx={{ color: 'text.disabled' }} noWrap>
            {work.customer_name || 'No customer'}
            {work.customer_phone ? ` · ${work.customer_phone}` : ''}
            {' · '}
            {new Date(work.created_at).toLocaleString()}
          </Typography>
        </Box>

        <Stack direction="row" spacing={0.75} flexWrap="wrap" useFlexGap alignItems="center">
          <StreamChip name={work.stream_name} color={work.stream_color} />
          <CategoryTag name={work.category_name} color={work.category_color} />
          <StatusChip kind="work" status={work.completed ? 'completed' : 'in_progress'} />
          <StatusChip kind="payment" status={workPaymentStatus(work)} />
          {work.is_overdue && !work.completed && (
            <StatusChip kind="work" status="overdue" label={`Overdue (${work.days_outstanding} days)`} />
          )}
        </Stack>

        <Stack
          direction="row"
          spacing={1}
          alignItems="center"
          justifyContent={{ xs: 'space-between', md: 'flex-end' }}
          sx={{ flexShrink: 0, minWidth: { md: 180 } }}
        >
          <Typography variant="subtitle2">{formatCurrency(work.price)}</Typography>
          <RowActions
            actions={[
              {
                label: 'Mark completed',
                icon: 'solar:check-circle-bold',
                color: 'success',
                hidden: work.completed,
                onClick: onComplete,
              },
              {
                label: 'Reopen work',
                icon: 'solar:refresh-bold-duotone',
                color: 'warning',
                hidden: !work.completed,
                onClick: onReopen,
              },
              { label: 'Delete work', icon: 'solar:trash-bin-trash-bold-duotone', color: 'error', onClick: onDelete },
            ]}
          />
        </Stack>
      </Stack>
    </Card>
  );
}
