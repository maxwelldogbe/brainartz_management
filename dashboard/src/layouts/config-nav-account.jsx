import { paths } from 'src/routes/paths';

import { Iconify } from 'src/components/iconify';

// ----------------------------------------------------------------------

export const _account = [
  {
    label: 'Home',
    href: '/',
    icon: <Iconify icon="solar:home-angle-bold-duotone" />,
  },
  {
    label: 'Account settings',
    href: paths.dashboard.account,
    icon: <Iconify icon="solar:settings-bold-duotone" />,
  },
  {
    label: 'Change password',
    href: paths.dashboard.accountPassword,
    icon: <Iconify icon="solar:shield-keyhole-bold-duotone" />,
  },
];

// Admin-only sections shown in the account drawer under their own headings.
export const _accountAdmin = [
  {
    subheader: 'Administration',
    items: [
      { label: 'Streams', href: paths.dashboard.streams, icon: <Iconify icon="solar:layers-bold-duotone" /> },
      { label: 'Job categories', href: paths.dashboard.jobCategories, icon: <Iconify icon="solar:widget-5-bold-duotone" /> },
      { label: 'Workers', href: paths.dashboard.workers, icon: <Iconify icon="solar:users-group-rounded-bold-duotone" /> },
    ],
  },
  {
    subheader: 'Marketing',
    items: [
      { label: 'SMS', href: paths.dashboard.sms, icon: <Iconify icon="solar:chat-round-dots-bold-duotone" /> },
      { label: 'Message templates', href: paths.dashboard.marketingMessages, icon: <Iconify icon="solar:document-text-bold-duotone" /> },
    ],
  },
];
