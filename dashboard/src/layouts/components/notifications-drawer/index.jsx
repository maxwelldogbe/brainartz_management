import { m } from 'framer-motion';
import { useMemo, useState, useEffect, useCallback } from 'react';

import Tab from '@mui/material/Tab';
import Box from '@mui/material/Box';
import Stack from '@mui/material/Stack';
import Badge from '@mui/material/Badge';
import Drawer from '@mui/material/Drawer';
import Button from '@mui/material/Button';
import SvgIcon from '@mui/material/SvgIcon';
import Tooltip from '@mui/material/Tooltip';
import Typography from '@mui/material/Typography';
import IconButton from '@mui/material/IconButton';

import { useBoolean } from 'src/hooks/use-boolean';
import { useRealtimeUpdate } from 'src/hooks/use-realtime-update';

import axios, { endpoints } from 'src/utils/axios';
import { extractErrorMessage } from 'src/utils/extract-error-message';
import { normalizeListResponse } from 'src/utils/normalize-list-response';

import { Label } from 'src/components/label';
import { Iconify } from 'src/components/iconify';
import { varHover } from 'src/components/animate';
import { Scrollbar } from 'src/components/scrollbar';
import { CustomTabs } from 'src/components/custom-tabs';

import { useAuthContext } from 'src/auth/hooks';

import { NotificationItem } from './notification-item';

// ----------------------------------------------------------------------
// The template's notification area, wired to /api/services/notifications/.
// The backend only returns actionable types (new work, low stock, restock
// requests and their approval/rejection).

const TYPE_META = {
  new_work: { icon: 'solar:clipboard-add-bold-duotone', category: 'Work' },
  low_stock: { icon: 'solar:danger-triangle-bold-duotone', category: 'Inventory' },
  material_request: { icon: 'solar:box-bold-duotone', category: 'Restock' },
  procurement_created: { icon: 'solar:box-bold-duotone', category: 'Restock' },
  procurement_delivered: { icon: 'solar:check-circle-bold-duotone', category: 'Restock' },
  stock_adjustment_approved: { icon: 'solar:check-circle-bold-duotone', category: 'Restock' },
  stock_adjustment_rejected: { icon: 'solar:close-circle-bold-duotone', category: 'Restock' },
};

const escapeHtml = (value) =>
  String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// Map an API notification onto the shape NotificationItem renders. The item renders
// `title` as HTML, so every server value is escaped first.
const toItem = (n) => {
  const meta = TYPE_META[n.notification_type] || {
    icon: 'solar:bell-bing-bold-duotone',
    category: '',
  };
  return {
    id: n.id,
    title: `<p><strong>${escapeHtml(n.title || 'Notification')}</strong></p><p>${escapeHtml(n.message)}</p>`,
    createdAt: n.created_at,
    category: meta.category,
    icon: meta.icon,
    isUnRead: !n.is_read,
  };
};

// ----------------------------------------------------------------------

export function NotificationsDrawer({ sx, ...other }) {
  const drawer = useBoolean();
  const { authenticated } = useAuthContext();

  const [currentTab, setCurrentTab] = useState('all');
  const [notifications, setNotifications] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    if (!authenticated) return;
    setLoading(true);
    setError('');
    try {
      const res = await axios.get(endpoints.services.notifications);
      setNotifications(normalizeListResponse(res.data).map(toItem));
    } catch (e) {
      setError(extractErrorMessage(e));
    } finally {
      setLoading(false);
    }
  }, [authenticated]);

  // Load on sign-in so the badge is correct before the drawer is opened,
  // then refresh whenever the server broadcasts a notification change.
  useEffect(() => {
    load();
  }, [load]);

  useRealtimeUpdate(load, ['notification']);

  const handleChangeTab = useCallback((event, newValue) => {
    setCurrentTab(newValue);
  }, []);

  const totalUnRead = notifications.filter((item) => item.isUnRead).length;

  const tabs = [
    { value: 'all', label: 'All', count: notifications.length },
    { value: 'unread', label: 'Unread', count: totalUnRead },
    { value: 'read', label: 'Read', count: notifications.length - totalUnRead },
  ];

  const visible = useMemo(() => {
    if (currentTab === 'unread') return notifications.filter((n) => n.isUnRead);
    if (currentTab === 'read') return notifications.filter((n) => !n.isUnRead);
    return notifications;
  }, [notifications, currentTab]);

  const handleMarkAllAsRead = async () => {
    try {
      await axios.post(endpoints.services.notificationsMarkAllRead);
      setNotifications((prev) => prev.map((n) => ({ ...n, isUnRead: false })));
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  const handleMarkAsRead = async (id) => {
    try {
      await axios.post(endpoints.services.notificationMarkRead(id));
      setNotifications((prev) => prev.map((n) => (n.id === id ? { ...n, isUnRead: false } : n)));
    } catch (e) {
      setError(extractErrorMessage(e));
    }
  };

  const renderHead = (
    <Stack direction="row" alignItems="center" sx={{ py: 2, pl: 2.5, pr: 1, minHeight: 68 }}>
      <Typography variant="h6" sx={{ flexGrow: 1 }}>
        Notifications
      </Typography>

      {!!totalUnRead && (
        <Tooltip title="Mark all as read">
          <IconButton color="primary" onClick={handleMarkAllAsRead}>
            <Iconify icon="eva:done-all-fill" />
          </IconButton>
        </Tooltip>
      )}

      <IconButton onClick={drawer.onFalse} sx={{ display: { xs: 'inline-flex', sm: 'none' } }}>
        <Iconify icon="mingcute:close-line" />
      </IconButton>
    </Stack>
  );

  const renderTabs = (
    <CustomTabs variant="fullWidth" value={currentTab} onChange={handleChangeTab}>
      {tabs.map((tab) => (
        <Tab
          key={tab.value}
          iconPosition="end"
          value={tab.value}
          label={tab.label}
          icon={
            <Label
              variant={((tab.value === 'all' || tab.value === currentTab) && 'filled') || 'soft'}
              color={
                (tab.value === 'unread' && 'info') ||
                (tab.value === 'read' && 'success') ||
                'default'
              }
            >
              {tab.count}
            </Label>
          }
        />
      ))}
    </CustomTabs>
  );

  const renderList = (
    <Scrollbar>
      <Box component="ul" sx={{ p: 0, m: 0, listStyle: 'none' }}>
        {visible.map((notification) => (
          <Box component="li" key={notification.id} sx={{ display: 'flex' }}>
            <NotificationItem
              notification={notification}
              onClick={() => notification.isUnRead && handleMarkAsRead(notification.id)}
            />
          </Box>
        ))}
      </Box>
      {!visible.length && (
        <Typography variant="body2" sx={{ p: 2.5, color: error ? 'error.main' : 'text.secondary' }}>
          {error || (loading ? 'Loading…' : 'No notifications.')}
        </Typography>
      )}
    </Scrollbar>
  );

  return (
    <>
      <IconButton
        component={m.button}
        whileTap="tap"
        whileHover="hover"
        variants={varHover(1.05)}
        onClick={drawer.onTrue}
        sx={sx}
        {...other}
      >
        <Badge badgeContent={totalUnRead} color="error">
          <SvgIcon>
            {/* https://icon-sets.iconify.design/solar/bell-bing-bold-duotone/ */}
            <path
              fill="currentColor"
              d="M18.75 9v.704c0 .845.24 1.671.692 2.374l1.108 1.723c1.011 1.574.239 3.713-1.52 4.21a25.794 25.794 0 0 1-14.06 0c-1.759-.497-2.531-2.636-1.52-4.21l1.108-1.723a4.393 4.393 0 0 0 .693-2.374V9c0-3.866 3.022-7 6.749-7s6.75 3.134 6.75 7"
              opacity="0.5"
            />
            <path
              fill="currentColor"
              d="M12.75 6a.75.75 0 0 0-1.5 0v4a.75.75 0 0 0 1.5 0zM7.243 18.545a5.002 5.002 0 0 0 9.513 0c-3.145.59-6.367.59-9.513 0"
            />
          </SvgIcon>
        </Badge>
      </IconButton>

      <Drawer
        open={drawer.value}
        onClose={drawer.onFalse}
        anchor="right"
        slotProps={{ backdrop: { invisible: true } }}
        PaperProps={{ sx: { width: 1, maxWidth: 420 } }}
      >
        {renderHead}

        {renderTabs}

        {renderList}

        <Box sx={{ p: 1 }}>
          <Button fullWidth size="large" onClick={drawer.onFalse}>
            Close
          </Button>
        </Box>
      </Drawer>
    </>
  );
}
