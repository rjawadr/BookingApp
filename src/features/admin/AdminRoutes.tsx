import { Navigate, Route, Routes } from 'react-router-dom';
import { AdminAuditPage } from './AdminAuditPage.tsx';
import { AdminItemsPage } from './AdminItemsPage.tsx';
import { AdminOrderDetailPage } from './AdminOrderDetailPage.tsx';
import { AdminOrdersPage } from './AdminOrdersPage.tsx';
import { AdminReportsPage } from './AdminReportsPage.tsx';
import { AdminSettingsPage } from './AdminSettingsPage.tsx';
import { AdminUsersPage } from './AdminUsersPage.tsx';

export default function AdminRoutes() {
  return (
    <Routes>
      <Route index element={<AdminOrdersPage />} />
      <Route path="orders" element={<AdminOrdersPage />} />
      <Route path="orders/:id" element={<AdminOrderDetailPage />} />
      <Route path="reports" element={<AdminReportsPage />} />
      <Route path="audit" element={<AdminAuditPage />} />
      <Route path="items" element={<AdminItemsPage />} />
      <Route path="users" element={<AdminUsersPage />} />
      <Route path="settings" element={<AdminSettingsPage />} />
      <Route path="*" element={<Navigate to="/admin" replace />} />
    </Routes>
  );
}
