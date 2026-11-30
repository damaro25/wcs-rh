import { Center, Loader } from '@mantine/core';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './auth/AuthProvider';
import { AppLayout } from './components/AppLayout';
import { RequirePermission } from './components/RequirePermission';
import { AuditPage } from './pages/AuditPage';
import { ConflictsPage } from './pages/ConflictsPage';
import { ContractRulesPage } from './pages/ContractRulesPage';
import { DeadlinesPage } from './pages/DeadlinesPage';
import { TemplatesPage } from './pages/TemplatesPage';
import { ChangePasswordPage } from './pages/ChangePasswordPage';
import { DashboardPage } from './pages/DashboardPage';
import { EmployeeCreatePage } from './pages/EmployeeCreatePage';
import { EmployeeDetailPage } from './pages/EmployeeDetailPage';
import { EmployeesPage } from './pages/EmployeesPage';
import { LoginPage } from './pages/LoginPage';
import { UsersPage } from './pages/UsersPage';

export function App() {
  const { user, loading } = useAuth();

  if (loading) {
    return (
      <Center mih="100vh">
        <Loader />
      </Center>
    );
  }
  if (!user) return <LoginPage />;
  if (user.mustChangePassword) return <ChangePasswordPage />;

  return (
    <Routes>
      <Route element={<AppLayout />}>
        <Route index element={<DashboardPage />} />
        <Route
          path="employees"
          element={
            <RequirePermission permission="employee:read">
              <EmployeesPage />
            </RequirePermission>
          }
        />
        <Route
          path="employees/new"
          element={
            <RequirePermission permission="employee:create">
              <EmployeeCreatePage />
            </RequirePermission>
          }
        />
        <Route
          path="employees/:id"
          element={
            <RequirePermission permission="employee:read">
              <EmployeeDetailPage />
            </RequirePermission>
          }
        />
        <Route
          path="deadlines"
          element={
            <RequirePermission permission="contract:read">
              <DeadlinesPage />
            </RequirePermission>
          }
        />
        <Route
          path="contract-templates"
          element={
            <RequirePermission permission="template:read">
              <TemplatesPage />
            </RequirePermission>
          }
        />
        <Route
          path="contract-rules"
          element={
            <RequirePermission permission="contract:read">
              <ContractRulesPage />
            </RequirePermission>
          }
        />
        <Route
          path="conflicts"
          element={
            <RequirePermission permission="sync.conflict:read">
              <ConflictsPage />
            </RequirePermission>
          }
        />
        <Route
          path="users"
          element={
            <RequirePermission permission="user:read">
              <UsersPage />
            </RequirePermission>
          }
        />
        <Route
          path="audit"
          element={
            <RequirePermission permission="audit:read">
              <AuditPage />
            </RequirePermission>
          }
        />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Route>
    </Routes>
  );
}
