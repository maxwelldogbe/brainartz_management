import { Helmet } from 'react-helmet-async';
import { useCallback, useEffect, useState } from 'react';

import Chip from '@mui/material/Chip';
import Alert from '@mui/material/Alert';
import Container from '@mui/material/Container';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { CONFIG } from 'src/config-global';
import { ListRow, ListRows } from 'src/components/list-row';

// ----------------------------------------------------------------------

const metadata = { title: `Customer contacts | Dashboard - ${CONFIG.appName}` };

export default function CustomerContactsPage() {
  const [rows, setRows] = useState([]);
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(endpoints.services.customerContacts, {
        params: search ? { search } : {},
      });
      setRows(normalizeListResponse(res.data));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => load(), 300);
    return () => clearTimeout(t);
  }, [load]);

  const toggleOpt = async (row, optIn) => {
    setError('');
    try {
      if (optIn) {
        await axios.post(`${endpoints.services.customerContacts}${row.id}/opt_in/`);
      } else {
        await axios.post(`${endpoints.services.customerContacts}${row.id}/opt_out/`);
      }
      await load();
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  return (
    <>
      <Helmet>
        <title>{metadata.title}</title>
      </Helmet>

      <Container maxWidth="lg">
        <Typography variant="h4" sx={{ mb: 2 }}>
          Customer contacts
        </Typography>

        <TextField
          label="Search"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          fullWidth
          sx={{ mb: 2 }}
        />

        {error && (
          <Alert severity="error" sx={{ mb: 2 }}>
            {error}
          </Alert>
        )}

        <ListRows
          loading={loading}
          items={rows}
          emptyIcon="solar:user-id-bold-duotone"
          emptyTitle="No customers yet"
          emptyDescription="Customers are added automatically when works are created with contact details."
        >
          {rows.map((r) => (
            <ListRow
              key={r.id}
              title={r.name}
              meta={`${r.phone} · ${r.total_works} ${r.total_works === 1 ? 'work' : 'works'}`}
              chips={
                <Chip
                  size="small"
                  variant="soft"
                  color={r.opted_out ? 'default' : 'success'}
                  label={r.opted_out ? 'Opted out' : 'Marketing OK'}
                />
              }
              amount={Number(r.total_spent || 0).toFixed(2)}
              amountCaption="Spent"
              actions={[
                r.opted_out
                  ? { label: 'Opt in to marketing', icon: 'solar:bell-bold', onClick: () => toggleOpt(r, true) }
                  : { label: 'Opt out of marketing', icon: 'solar:bell-off-bold', onClick: () => toggleOpt(r, false) },
              ]}
            />
          ))}
        </ListRows>
      </Container>
    </>
  );
}
