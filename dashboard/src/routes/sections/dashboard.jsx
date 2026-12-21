import { lazy, Suspense } from 'react';
import { Outlet, Navigate } from 'react-router-dom';

import { paths } from '../paths';
import { CONFIG } from '../../config-global';
import { AuthGuard } from '../../auth/guard';
import { useAuthContext } from '../../auth/hooks';
import { DashboardLayout } from '../../layouts/dashboard';
import { LoadingScreen } from '../../components/loading-screen';
import { RoleBasedGuard } from '../../auth/guard/role-based-guard';
import { isAdmin, WORKER_FEATURE, canAccessFeature } from '../../utils/roles';

// ----------------------------------------------------------------------

const OverviewPage = lazy(() => import('../../pages/dashboard/overview'));
const WorksPage = lazy(() => import('../../pages/dashboard/works'));
const WorksArchivePage = lazy(() => import('../../pages/dashboard/works-archive'));
const PaymentsPage = lazy(() => import('../../pages/dashboard/payments'));
const AccountSettingsPage = lazy(() => import('../../pages/dashboard/account-settings'));
const SalesReportsPage = lazy(() => import('../../pages/dashboard/sales-reports'));
const JobCategoriesPage = lazy(() => import('../../pages/dashboard/job-categories'));
const WorkersPage = lazy(() => import('../../pages/dashboard/workers'));
const MaterialsPage = lazy(() => import('../../pages/dashboard/materials'));
const RestockPage = lazy(() => import('../../pages/dashboard/restock'));
const InventoryHistoryPage = lazy(() => import('../../pages/dashboard/inventory-history'));
const CustomerContactsPage = lazy(() => import('../../pages/dashboard/customer-contacts'));
const MarketingMessagesPage = lazy(() => import('../../pages/dashboard/marketing-messages'));
const SmsPage = lazy(() => import('../../pages/dashboard/sms'));
const StreamsPage = lazy(() => import('../../pages/dashboard/streams'));

// Screens merged into others. Their page files are kept (unrouted) so the change is
// easy to reverse; old URLs redirect to the screen that now holds the same actions.
//   credit-works                  -> payments ("Credit owed" tab)
//   procurement, pending-stock    -> restock
//   stock-movements, job-materials -> inventory-history (admin only)
//   material-usage                -> materials (admins use direct adjustment)
//   admin-insights                -> overview (Insights tab, admin only)

// ----------------------------------------------------------------------

function AdminGuard({ children }) {
  const { user } = useAuthContext();
  return (
    <RoleBasedGuard hasContent acceptRoles={['admin']} currentRole={user?.role}>
      {children}
    </RoleBasedGuard>
  );
}

function FeatureGuard({ feature, children }) {
  const { user } = useAuthContext();
  const allowed = isAdmin(user?.role) || canAccessFeature(user, feature);
  if (allowed) {
    return children;
  }
  return <RoleBasedGuard hasContent acceptRoles={[]} currentRole={user?.role} />;
}

function LayoutContent() {
  return (
    <DashboardLayout>
      <Suspense fallback={<LoadingScreen />}>
        <Outlet />
      </Suspense>
    </DashboardLayout>
  );
}

const redirect = (to) => <Navigate to={to} replace />;

export const dashboardRoutes = [
  {
    path: 'dashboard',
    element: CONFIG.auth.skip ? <LayoutContent /> : <AuthGuard><LayoutContent /></AuthGuard>,
    children: [
      { element: <OverviewPage />, index: true },
      { path: 'account', element: <AccountSettingsPage /> },
      // Old link: Profile now lives in Account settings.
      { path: 'profile', element: redirect(`${paths.dashboard.account}?tab=profile`) },
      {
        path: 'works',
        element: <FeatureGuard feature={WORKER_FEATURE.WORKS}><WorksPage /></FeatureGuard>,
      },
      {
        path: 'works-archive',
        element: <FeatureGuard feature={WORKER_FEATURE.WORKS}><WorksArchivePage /></FeatureGuard>,
      },
      {
        path: 'payments',
        element: <FeatureGuard feature={WORKER_FEATURE.PAYMENTS}><PaymentsPage /></FeatureGuard>,
      },
      {
        path: 'sales-reports',
        element: <FeatureGuard feature={WORKER_FEATURE.SALES_REPORTS}><SalesReportsPage /></FeatureGuard>,
      },
      {
        path: 'materials',
        element: <FeatureGuard feature={WORKER_FEATURE.INVENTORY}><MaterialsPage /></FeatureGuard>,
      },
      {
        path: 'restock',
        element: <FeatureGuard feature={WORKER_FEATURE.INVENTORY}><RestockPage /></FeatureGuard>,
      },
      { path: 'inventory-history', element: <AdminGuard><InventoryHistoryPage /></AdminGuard> },
      {
        path: 'customer-contacts',
        element: <FeatureGuard feature={WORKER_FEATURE.CUSTOMERS}><CustomerContactsPage /></FeatureGuard>,
      },
      { path: 'job-categories', element: <AdminGuard><JobCategoriesPage /></AdminGuard> },
      { path: 'streams', element: <AdminGuard><StreamsPage /></AdminGuard> },
      { path: 'workers', element: <AdminGuard><WorkersPage /></AdminGuard> },
      { path: 'marketing-messages', element: <AdminGuard><MarketingMessagesPage /></AdminGuard> },
      { path: 'sms', element: <AdminGuard><SmsPage /></AdminGuard> },

      // Retired screens -> merged destinations (each destination applies its own guard).
      { path: 'credit-works', element: redirect(`${paths.dashboard.payments}?tab=credit`) },
      { path: 'procurement', element: redirect(paths.dashboard.restock) },
      { path: 'pending-stock', element: redirect(paths.dashboard.restock) },
      { path: 'stock-movements', element: redirect(paths.dashboard.inventoryHistory) },
      { path: 'job-materials', element: redirect(`${paths.dashboard.inventoryHistory}?source=job`) },
      { path: 'material-usage', element: redirect(paths.dashboard.materials) },
      { path: 'admin-insights', element: redirect(`${paths.dashboard.root}?tab=insights`) },
    ],
  },
];
