import { paths } from 'src/routes/paths';

import { CONFIG } from 'src/config-global';

import { SvgColor } from 'src/components/svg-color';

// ----------------------------------------------------------------------

const icon = (name) => <SvgColor src={`${CONFIG.assetsDir}/assets/icons/navbar/${name}.svg`} />;

const ICONS = {
  user: icon('ic-user'),
  order: icon('ic-order'),
  invoice: icon('ic-invoice'),
  analytics: icon('ic-analytics'),
  dashboard: icon('ic-dashboard'),
  banking: icon('ic-banking'),
  product: icon('ic-product'),
  ecommerce: icon('ic-ecommerce'),
  mail: icon('ic-mail'),
  tour: icon('ic-tour'),
};

// ----------------------------------------------------------------------

const navData = [
  {
    subheader: 'General',
    items: [
      { title: 'Overview', path: paths.dashboard.root, icon: ICONS.dashboard },
      { title: 'Works', path: paths.dashboard.works, icon: ICONS.order },
      { title: 'Payments', path: paths.dashboard.payments, icon: ICONS.invoice },
      { title: 'Works archive', path: paths.dashboard.worksArchive, icon: ICONS.analytics },
    ],
  },
  {
    subheader: 'Sales & reporting',
    items: [
      { title: 'Sales reports', path: paths.dashboard.salesReports, icon: ICONS.analytics },
    ],
  },
  {
    subheader: 'Inventory',
    items: [
      { title: 'Materials', path: paths.dashboard.materials, icon: ICONS.product },
      { title: 'Restock', path: paths.dashboard.restock, icon: ICONS.ecommerce },
      { title: 'History', path: paths.dashboard.inventoryHistory, icon: ICONS.analytics },
    ],
  },
  {
    subheader: 'Customers',
    items: [{ title: 'Contacts', path: paths.dashboard.customerContacts, icon: ICONS.mail }],
  },
];

// Administration and Marketing live in the account drawer (right side), not the sidebar.
// Listed here too so the header search still finds them for admins.
const adminNavData = [
  {
    subheader: 'Administration',
    items: [
      { title: 'Streams', path: paths.dashboard.streams, icon: ICONS.tour },
      { title: 'Job categories', path: paths.dashboard.jobCategories, icon: ICONS.tour },
      { title: 'Workers', path: paths.dashboard.workers, icon: ICONS.user },
    ],
  },
  {
    subheader: 'Marketing',
    items: [
      { title: 'SMS', path: paths.dashboard.sms, icon: ICONS.mail },
      { title: 'Message templates', path: paths.dashboard.marketingMessages, icon: ICONS.mail },
    ],
  },
];

export { navData, adminNavData };
export default navData;
