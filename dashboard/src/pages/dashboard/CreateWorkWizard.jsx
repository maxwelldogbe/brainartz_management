import { useEffect, useMemo, useState } from 'react';

import Alert from '@mui/material/Alert';
import Autocomplete from '@mui/material/Autocomplete';
import Button from '@mui/material/Button';
import Dialog from '@mui/material/Dialog';
import DialogActions from '@mui/material/DialogActions';
import DialogContent from '@mui/material/DialogContent';
import DialogTitle from '@mui/material/DialogTitle';
import MenuItem from '@mui/material/MenuItem';
import ListSubheader from '@mui/material/ListSubheader';
import Stack from '@mui/material/Stack';
import Step from '@mui/material/Step';
import StepLabel from '@mui/material/StepLabel';
import Stepper from '@mui/material/Stepper';
import TextField from '@mui/material/TextField';
import Typography from '@mui/material/Typography';
import LoadingButton from '@mui/lab/LoadingButton';
import { useTheme } from '@mui/material/styles';
import useMediaQuery from '@mui/material/useMediaQuery';

import axios, { endpoints } from 'src/utils/axios';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { StreamChip, ALL_STREAMS } from 'src/components/stream';

const baseSteps = ['Work and material', 'Billing and discount', 'Payment and due date'];

const paymentMethods = [
  { value: 'cash', label: 'Cash' },
  { value: 'mobile_money', label: 'Mobile money' },
  { value: 'card', label: 'Card' },
  { value: 'bank_transfer', label: 'Transfer' },
  { value: 'credit', label: 'Credit' },
];

const initialState = {
  category: '', title: '', description: '', quantity: '', width: '', height: '',
  discount_amount: '0', amount_paid: '0', payment_method: 'cash',
  payment_tracking_number: '', payment_note: '', due_date: '',
  customer_name: '', customer_phone: '', note: '',
};

const messageFromError = (error) => {
  if (typeof error === 'string') return error;
  if (error?.detail) return error.detail;
  if (error?.non_field_errors?.length) return error.non_field_errors[0];
  if (error && typeof error === 'object') {
    const field = Object.values(error).find((value) => Array.isArray(value) && value.length);
    if (field) return field[0];
  }
  return 'Request failed';
};

/**
 * `stream` is the stream tab the user is on (a stream id or ALL_STREAMS). With a stream
 * selected only that stream's categories are offered, so a job cannot be recorded under
 * the wrong stream; under All the categories are grouped by stream.
 */
export default function CreateWorkWizard({ open, onClose, onCreated, stream = ALL_STREAMS }) {
  const lockedStream = stream !== ALL_STREAMS && stream != null;
  const [step, setStep] = useState(0);
  const [form, setForm] = useState(initialState);
  const [categories, setCategories] = useState([]);
  const [contacts, setContacts] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [loadingCategories, setLoadingCategories] = useState(false);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    setCategories([]);
    setLoadingCategories(true);
    // Contacts load on their own: if they fail, the worker can still type the customer in.
    axios.get(endpoints.services.customerContacts)
      .then((contactsResponse) => {
        if (!cancelled) setContacts(normalizeListResponse(contactsResponse.data));
      })
      .catch(() => {
        if (!cancelled) setContacts([]);
      });
    axios.get(endpoints.services.categoriesSelect, { params: lockedStream ? { stream } : {} })
      .then((categoriesResponse) => {
        if (cancelled) return;
        const options = normalizeListResponse(categoriesResponse.data);
        setCategories(options);
        // Drop a category picked earlier that is not in this stream.
        setForm((previous) => (
          previous.category && !options.some((item) => String(item.id) === String(previous.category))
            ? { ...previous, category: '' }
            : previous
        ));
      })
      .catch((requestError) => {
        if (!cancelled) setError(messageFromError(requestError));
      })
      .finally(() => {
        if (!cancelled) setLoadingCategories(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open, lockedStream, stream]);

  // Under All, group the options by stream so the stream is visible while choosing.
  const categoryOptions = useMemo(() => {
    if (lockedStream) {
      return categories.map((item) => <MenuItem key={item.id} value={item.id}>{item.name}</MenuItem>);
    }
    const items = [];
    let lastStream;
    categories.forEach((item) => {
      if (item.stream !== lastStream) {
        lastStream = item.stream;
        items.push(<ListSubheader key={`stream-${item.stream}`}>{item.stream_name || 'No stream'}</ListSubheader>);
      }
      items.push(<MenuItem key={item.id} value={item.id} sx={{ pl: 3 }}>{item.name}</MenuItem>);
    });
    return items;
  }, [categories, lockedStream]);
  const lockedStreamInfo = lockedStream ? categories[0] : null;

  const category = categories.find((item) => String(item.id) === String(form.category));
  // The picked customer is whichever saved contact has the phone in the form, so editing
  // the phone by hand clears the pick instead of leaving a stale one.
  const selectedContact = contacts.find((item) => item.phone && item.phone === form.customer_phone.trim()) || null;
  const materialName = category?.material_name || category?.default_material_name;
  const materialStock = category?.material_stock ?? category?.default_material_stock ?? 0;
  const pricingUnit = category?.pricing_unit || 'flat';
  const quantity = pricingUnit === 'sq_ft'
    ? Number(form.width || 0) * Number(form.height || 0)
    : Number(form.quantity || 0);
  const calculatedAmount = quantity * Number(category?.unit_rate || 0);
  const discountAmount = Number(form.discount_amount || 0);
  const netAmount = Math.max(calculatedAmount - discountAmount, 0);
  const amountPaid = Number(form.amount_paid || 0);
  const balance = Math.max(netAmount - amountPaid, 0);
  const customerInfoRequired = form.payment_method === 'credit' || balance > 0 || Boolean(category?.requires_customer_info);
  const steps = customerInfoRequired ? [...baseSteps, 'Customer details'] : baseSteps;
  const stockAvailable = Boolean(category && quantity > 0 && quantity <= Number(materialStock));
  const isLastStep = step === steps.length - 1;

  useEffect(() => {
    if (step >= steps.length) setStep(steps.length - 1);
  }, [step, steps.length]);

  const update = (field, value) => {
    setForm((previous) => ({
      ...previous,
      [field]: value,
      ...(field === 'payment_method' && value === 'credit' ? { amount_paid: '0' } : {}),
    }));
    setError('');
  };

  const canContinue = useMemo(() => {
    if (step === 0) return Boolean(category && stockAvailable && form.title.trim() && form.description.trim());
    if (step === 1) return discountAmount >= 0 && discountAmount <= calculatedAmount;
    if (step === 2) return amountPaid >= 0 && amountPaid <= netAmount && (balance === 0 || Boolean(form.due_date));
    return Boolean(form.customer_name.trim() && form.customer_phone.trim());
  }, [amountPaid, balance, calculatedAmount, category, discountAmount, form, netAmount, stockAvailable, step]);

  const submit = async () => {
    setSaving(true);
    setError('');
    try {
      await axios.post(endpoints.services.works, {
        title: form.title.trim(),
        description: form.description.trim(),
        category: Number(form.category),
        material_quantity: quantity,
        material_quantity_used: quantity,
        discount_amount: discountAmount,
        amount_paid: amountPaid,
        payment_method: form.payment_method,
        payment_tracking_number: form.payment_tracking_number,
        payment_note: form.payment_note,
        due_date: balance > 0 ? form.due_date : null,
        customer_name: form.customer_name.trim(),
        customer_phone: form.customer_phone.trim(),
        note: form.note,
      });
      setForm(initialState);
      setStep(0);
      onClose();
      onCreated();
    } catch (requestError) {
      setError(messageFromError(requestError));
    } finally {
      setSaving(false);
    }
  };

  // Styling only: full-screen with a sticky large main action on phones.
  const theme = useTheme();
  const isPhone = useMediaQuery(theme.breakpoints.down('sm'));
  const mainSize = isPhone ? 'large' : 'medium';

  return (
    <Dialog open={open} onClose={onClose} fullWidth maxWidth="sm" fullScreen={isPhone}>
      <DialogTitle>Create work</DialogTitle>
      <DialogContent>
        <Stepper activeStep={step} alternativeLabel={isPhone} sx={{ py: 2 }}>
          {steps.map((label) => <Step key={label}><StepLabel>{label}</StepLabel></Step>)}
        </Stepper>
        <Stack spacing={2} sx={{ pt: 1 }}>
          {error && <Alert severity="error">{error}</Alert>}
          {step === 0 && (
            <>
              {lockedStream && lockedStreamInfo && (
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>Recording under</Typography>
                  <StreamChip name={lockedStreamInfo.stream_name} color={lockedStreamInfo.stream_color} />
                </Stack>
              )}
              {lockedStream && !loadingCategories && categories.length === 0 && (
                <Alert severity="warning">
                  This stream has no active job categories. Add one under Job categories, or switch to another stream.
                </Alert>
              )}
              <TextField
                select
                label="Job category"
                value={form.category}
                onChange={(event) => update('category', event.target.value)}
                disabled={loadingCategories || categories.length === 0}
                helperText={lockedStream ? 'Only categories in this stream are shown.' : undefined}
              >
                <MenuItem value="">Select category</MenuItem>
                {categoryOptions}
              </TextField>
              {category && !lockedStream && (
                <Stack direction="row" spacing={1} alignItems="center">
                  <Typography variant="body2" sx={{ color: 'text.secondary' }}>Stream</Typography>
                  <StreamChip name={category.stream_name} color={category.stream_color} />
                </Stack>
              )}
              {category && <Alert severity="info">{materialName || 'No material configured'} | {pricingUnit} | {materialStock} base units available</Alert>}
              <TextField label="Title" value={form.title} onChange={(event) => update('title', event.target.value)} />
              <TextField label="Description" multiline minRows={2} value={form.description} onChange={(event) => update('description', event.target.value)} />
              {pricingUnit === 'sq_ft' ? (
                <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
                  <TextField label="Width" type="number" value={form.width} onChange={(event) => update('width', event.target.value)} />
                  <TextField label="Height" type="number" value={form.height} onChange={(event) => update('height', event.target.value)} />
                </Stack>
              ) : <TextField label={`Quantity (${pricingUnit})`} type="number" value={form.quantity} onChange={(event) => update('quantity', event.target.value)} />}
              {category && quantity > Number(materialStock) && <Alert severity="error">Insufficient stock. Available: {materialStock}; required: {quantity}.</Alert>}
            </>
          )}
          {step === 1 && (
            <>
              <Typography>Calculated base amount: {calculatedAmount.toFixed(2)}</Typography>
              <TextField label="Discount amount" type="number" value={form.discount_amount} onChange={(event) => update('discount_amount', event.target.value)} />
              <Typography variant="h6">Net amount payable: {netAmount.toFixed(2)}</Typography>
            </>
          )}
          {step === 2 && (
            <>
              <Typography>Amount due: {netAmount.toFixed(2)}</Typography>
              <TextField select label="Payment method" value={form.payment_method} onChange={(event) => update('payment_method', event.target.value)}>
                {paymentMethods.map((method) => <MenuItem key={method.value} value={method.value}>{method.label}</MenuItem>)}
              </TextField>
              {form.payment_method !== 'credit' && <TextField label="Amount paid" type="number" value={form.amount_paid} onChange={(event) => update('amount_paid', event.target.value)} />}
              {form.payment_method !== 'credit' && amountPaid > 0 && <TextField label="Tracking number" value={form.payment_tracking_number} onChange={(event) => update('payment_tracking_number', event.target.value)} />}
              {(balance > 0 || form.payment_method === 'credit') && <TextField label="Payment due date" type="date" InputLabelProps={{ shrink: true }} value={form.due_date} onChange={(event) => update('due_date', event.target.value)} />}
              {form.payment_method === 'credit'
                ? <Alert severity="warning">This work will be recorded as credit.</Alert>
                : <Alert severity={balance > 0 ? 'warning' : 'success'}>{balance > 0 ? `Outstanding balance of ${balance.toFixed(2)} will be recorded as credit, due on the date above.` : 'Fully paid'}</Alert>}
            </>
          )}
          {isLastStep && step > 0 && category && (
            <Stack direction="row" spacing={1} alignItems="center">
              <Typography variant="body2" sx={{ color: 'text.secondary' }}>This work will be recorded under</Typography>
              <StreamChip name={category.stream_name} color={category.stream_color} />
            </Stack>
          )}
          {customerInfoRequired && step === 3 && (
            <>
              <Autocomplete
                options={contacts}
                value={selectedContact}
                onChange={(_, contact) => {
                  setForm((previous) => ({
                    ...previous,
                    customer_name: contact ? contact.name : '',
                    customer_phone: contact ? contact.phone : '',
                  }));
                  setError('');
                }}
                getOptionLabel={(contact) => `${contact.name} (${contact.phone})`}
                isOptionEqualToValue={(option, value) => option.id === value.id}
                filterOptions={(options, { inputValue }) => {
                  const needle = inputValue.trim().toLowerCase();
                  if (!needle) return options;
                  return options.filter((contact) => (
                    (contact.name || '').toLowerCase().includes(needle) || (contact.phone || '').includes(needle)
                  ));
                }}
                noOptionsText="No saved customer matches. Enter the details below."
                renderInput={(params) => (
                  <TextField
                    {...params}
                    label="Existing customer"
                    placeholder="Search by name or phone"
                    helperText="Pick a saved customer to fill in their details, or leave empty for a new customer."
                  />
                )}
              />
              <TextField required label="Customer name" value={form.customer_name} onChange={(event) => update('customer_name', event.target.value)} />
              <TextField required label="Customer phone" value={form.customer_phone} onChange={(event) => update('customer_phone', event.target.value)} />
              <TextField label="Work note" multiline minRows={2} value={form.note} onChange={(event) => update('note', event.target.value)} />
            </>
          )}
        </Stack>
      </DialogContent>
      <DialogActions
        sx={{
          ...(isPhone && {
            position: 'sticky',
            bottom: 0,
            bgcolor: 'background.paper',
            borderTop: (t) => `1px solid ${t.vars.palette.divider}`,
            '& > *': { flex: 1 },
          }),
        }}
      >
        <Button variant="outlined" size={mainSize} onClick={step === 0 ? onClose : () => setStep((previous) => previous - 1)}>
          {step === 0 ? 'Cancel' : 'Back'}
        </Button>
        {!isLastStep ? (
          <Button variant="contained" color="primary" size={mainSize} disabled={!canContinue} onClick={() => setStep((previous) => previous + 1)}>
            Next
          </Button>
        ) : (
          <LoadingButton variant="contained" color="primary" size={mainSize} loading={saving} disabled={!canContinue} onClick={submit}>
            Create work
          </LoadingButton>
        )}
      </DialogActions>
    </Dialog>
  );
}
