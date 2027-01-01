import { useQuery } from "@tanstack/react-query";
import { useQueryClient } from "@tanstack/react-query";
import { lazy, Suspense, useEffect, type ReactNode } from "react";
import { Link, Navigate, Route, Routes, useLocation } from "react-router-dom";
import { ApiRequestError, getCurrentUser } from "./services/cmp-api.js";
import type { CmpRole, CmpUser } from "./services/cmp-api.js";
import { WelcomePage } from "./features/auth/welcome-page.js";

const AuthenticatedLayout = lazy(() =>
  import("./features/workspace/authenticated-layout.js").then((module) => ({ default: module.AuthenticatedLayout }))
);
const ComplaintDetailPage = lazy(() =>
  import("./features/complaints/complaint-pages.js").then((module) => ({ default: module.ComplaintDetailPage }))
);
const ComplaintListPage = lazy(() =>
  import("./features/complaints/complaint-pages.js").then((module) => ({ default: module.ComplaintListPage }))
);
const LoginPage = lazy(() =>
  import("./features/auth/login-page.js").then((module) => ({ default: module.LoginPage }))
);
const NewComplaintPage = lazy(() =>
  import("./features/complaints/complaint-pages.js").then((module) => ({ default: module.NewComplaintPage }))
);
const StaffTaskListPage = lazy(() =>
  import("./features/complaints/complaint-pages.js").then((module) => ({ default: module.StaffTaskListPage }))
);
const EmployeeDetailPage = lazy(() =>
  import("./features/management/employee-pages.js").then((module) => ({ default: module.EmployeeDetailPage }))
);
const EmployeeManagementPage = lazy(() =>
  import("./features/management/employee-pages.js").then((module) => ({ default: module.EmployeeManagementPage }))
);
const AdminViolationManagementPage = lazy(() =>
  import("./features/management/violation-pages.js").then((module) => ({ default: module.AdminViolationManagementPage }))
);
const ClientViolationListPage = lazy(() =>
  import("./features/management/violation-pages.js").then((module) => ({ default: module.ClientViolationListPage }))
);
const FieldWorkerViolationReportPage = lazy(() =>
  import("./features/management/violation-pages.js").then((module) => ({ default: module.FieldWorkerViolationReportPage }))
);
const FieldWorkerViolationListPage = lazy(() =>
  import("./features/management/violation-pages.js").then((module) => ({ default: module.FieldWorkerViolationListPage }))
);
const ViolationDetailPage = lazy(() =>
  import("./features/management/violation-pages.js").then((module) => ({ default: module.ViolationDetailPage }))
);
const ActivationPage = lazy(() =>
  import("./features/auth/activation-page.js").then((module) => ({ default: module.ActivationPage }))
);
const ClientRegistrationPage = lazy(() =>
  import("./features/auth/auth-pages.js").then((module) => ({ default: module.ClientRegistrationPage }))
);
const PasswordRecoveryPage = lazy(() =>
  import("./features/auth/auth-pages.js").then((module) => ({ default: module.PasswordRecoveryPage }))
);
const PasswordResetPage = lazy(() =>
  import("./features/auth/auth-pages.js").then((module) => ({ default: module.PasswordResetPage }))
);
const EmailChangeVerificationPage = lazy(() =>
  import("./features/auth/auth-pages.js").then((module) => ({ default: module.EmailChangeVerificationPage }))
);
const AccountPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.AccountPage }))
);
const AdminDashboardPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.AdminDashboardPage }))
);
const ClientDashboardPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.ClientDashboardPage }))
);
const ClientDirectoryPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.ClientDirectoryPage }))
);
const NotificationsPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.NotificationsPage }))
);
const ReportsPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.ReportsPage }))
);
const StaffDashboardPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.StaffDashboardPage }))
);
const TaskAssignmentsPage = lazy(() =>
  import("./features/workspace/workspace-pages.js").then((module) => ({ default: module.TaskAssignmentsPage }))
);
const BillingManagementPage = lazy(() =>
  import("./features/billing/billing-pages.js").then((module) => ({ default: module.BillingManagementPage }))
);
const ClientInvoicesPage = lazy(() =>
  import("./features/billing/billing-pages.js").then((module) => ({ default: module.ClientInvoicesPage }))
);
const ComplaintBillsPanelPage = lazy(() =>
  import("./features/billing/complaint-bills-panel.js").then((module) => ({ default: module.ComplaintBillsPanel }))
);
const AccessControlPage = lazy(() =>
  import("./features/workspace/access-control-page.js").then((module) => ({ default: module.AccessControlPage }))
);

function roleHomePath(_user: CmpUser): string {
  return "/dashboard";
}

function RoleRoute({
  user,
  allowedRoles,
  requiredPermission,
  children
}: {
  user: CmpUser;
  allowedRoles: CmpRole[];
  requiredPermission?: string;
  children: ReactNode;
}) {
  const authorized = allowedRoles.includes(user.role)
    && (!requiredPermission || user.permissions?.includes(requiredPermission) === true);
  return authorized
    ? children
    : (
      <section aria-labelledby="cmp-unauthorized-title" className="cmp-unauthorized" role="alert">
        <h1 id="cmp-unauthorized-title">Unauthorized access</h1>
        <p>Your account does not have permission to open this screen.</p>
        <Link to="/dashboard">Return to dashboard</Link>
      </section>
    );
}

function AuthenticatedRoutes({ user }: { user: CmpUser }) {
  return (
    <Routes>
      <Route element={<AuthenticatedLayout user={user} />}>
        <Route index element={<Navigate replace to={roleHomePath(user)} />} />
        <Route path="login" element={<Navigate replace to={roleHomePath(user)} />} />
        <Route
          path="dashboard"
          element={
            <RoleRoute allowedRoles={["ADMIN", "CLIENT", "MANAGER", "WORKER", "FIELD_WORKER"]} user={user}>
              {user.role === "ADMIN"
              || user.role === "MANAGER"
                ? <AdminDashboardPage user={user} />
                : user.role === "CLIENT"
                  ? <ClientDashboardPage user={user} />
                  : <StaffDashboardPage user={user} />}
            </RoleRoute>
          }
        />
        <Route
          path="profile"
          element={
            <RoleRoute allowedRoles={["ADMIN", "CLIENT", "MANAGER", "WORKER", "FIELD_WORKER"]} user={user}>
              <AccountPage user={user} />
            </RoleRoute>
          }
        />
        <Route
          path="settings"
          element={
            <RoleRoute allowedRoles={["ADMIN"]} user={user}>
              <AccountPage settings user={user} />
            </RoleRoute>
          }
        />
        <Route
          path="access-control"
          element={
            <RoleRoute allowedRoles={["ADMIN"]} requiredPermission="ACCESS_CONTROL:MANAGE" user={user}>
              <AccessControlPage user={user} />
            </RoleRoute>
          }
        />
        <Route
          path="clients"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER"]} user={user}>
              <ClientDirectoryPage />
            </RoleRoute>
          }
        />
        <Route
          path="task-assignments"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER"]} user={user}>
              <TaskAssignmentsPage />
            </RoleRoute>
          }
        />
        <Route
          path="reports"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER"]} user={user}>
              <ReportsPage />
            </RoleRoute>
          }
        />
        <Route
          path="billing"
          element={
            <RoleRoute allowedRoles={["ADMIN"]} user={user}>
              <BillingManagementPage />
            </RoleRoute>
          }
        />
        <Route
          path="maintenance-bills"
          element={
            <RoleRoute allowedRoles={["MANAGER", "WORKER", "FIELD_WORKER"]} user={user}>
              <ComplaintBillsPanelPage />
            </RoleRoute>
          }
        />
        <Route
          path="my-invoices"
          element={
            <RoleRoute allowedRoles={["CLIENT"]} user={user}>
              <ClientInvoicesPage />
            </RoleRoute>
          }
        />
        <Route
          path="complaints"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER", "CLIENT"]} user={user}>
              <ComplaintListPage user={user} />
            </RoleRoute>
          }
        />
        <Route
          path="complaints/new"
          element={
            <RoleRoute allowedRoles={["CLIENT"]} user={user}>
              <NewComplaintPage />
            </RoleRoute>
          }
        />
        <Route
          path="complaints/:complaintId"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER", "CLIENT"]} user={user}>
              <ComplaintDetailPage user={user} />
            </RoleRoute>
          }
        />
        <Route
          path="tasks"
          element={
            <RoleRoute allowedRoles={["WORKER", "FIELD_WORKER"]} user={user}>
              <StaffTaskListPage />
            </RoleRoute>
          }
        />
        <Route
          path="tasks/in-progress"
          element={
            <RoleRoute allowedRoles={["WORKER", "FIELD_WORKER"]} user={user}>
              <StaffTaskListPage view="in-progress" />
            </RoleRoute>
          }
        />
        <Route
          path="tasks/completed"
          element={
            <RoleRoute allowedRoles={["WORKER", "FIELD_WORKER"]} user={user}>
              <StaffTaskListPage view="completed" />
            </RoleRoute>
          }
        />
        <Route
          path="tasks/:complaintId"
          element={
            <RoleRoute allowedRoles={["WORKER", "FIELD_WORKER"]} user={user}>
              <ComplaintDetailPage user={user} />
            </RoleRoute>
          }
        />
        <Route
          path="notifications"
          element={
            <RoleRoute allowedRoles={["CLIENT", "WORKER", "FIELD_WORKER"]} user={user}>
              <NotificationsPage audience={user.role === "CLIENT" ? "CLIENT" : "TEAM"} />
            </RoleRoute>
          }
        />
        <Route
          path="employees"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER"]} user={user}>
              <EmployeeManagementPage
                canInviteAdmins={user.isOriginalSuperAdmin}
                canInviteManagers={user.role === "ADMIN" && user.permissions?.includes("EMPLOYEES:MANAGE") === true}
                canManageInvitations={user.role === "ADMIN" && user.permissions?.includes("EMPLOYEES:CREATE") === true}
              />
            </RoleRoute>
          }
        />
        <Route
          path="employees/:employeeId"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER"]} user={user}>
              <EmployeeDetailPage
                canEditProfile={user.permissions?.includes("EMPLOYEES:EDIT") === true}
                canManageInvitations={user.role === "ADMIN" && user.permissions?.includes("EMPLOYEES:CREATE") === true}
                canManagePermissions={user.role === "ADMIN" && user.permissions?.includes("ACCESS_CONTROL:MANAGE") === true}
                canManageAdmins={user.isOriginalSuperAdmin}
                canManageRoles={user.role === "ADMIN" && user.permissions?.includes("EMPLOYEES:MANAGE") === true}
                canManageSessions={user.role === "ADMIN" && user.permissions?.includes("EMPLOYEES:MANAGE") === true}
                canManageStatus={user.permissions?.includes("EMPLOYEES:EDIT") === true}
              />
            </RoleRoute>
          }
        />
        <Route
          path="violations/report"
          element={
            <RoleRoute allowedRoles={["FIELD_WORKER"]} user={user}>
              <FieldWorkerViolationReportPage />
            </RoleRoute>
          }
        />
        <Route
          path="violations/reported"
          element={
            <RoleRoute allowedRoles={["FIELD_WORKER"]} user={user}>
              <FieldWorkerViolationListPage />
            </RoleRoute>
          }
        />
        <Route
          path="violations"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER", "CLIENT"]} user={user}>
              {user.role === "ADMIN" || user.role === "MANAGER"
                ? <AdminViolationManagementPage canManageCategories={user.role === "ADMIN"} />
                : <ClientViolationListPage />}
            </RoleRoute>
          }
        />
        <Route
          path="violations/:violationId"
          element={
            <RoleRoute allowedRoles={["ADMIN", "MANAGER", "CLIENT", "FIELD_WORKER"]} user={user}>
              <ViolationDetailPage
                audience={user.role === "CLIENT" ? "CLIENT" : user.role === "FIELD_WORKER" ? "FIELD_WORKER" : "ADMIN"}
                canApproveFine={user.role === "ADMIN"}
              />
            </RoleRoute>
          }
        />
        <Route path="*" element={<Navigate replace to={roleHomePath(user)} />} />
      </Route>
    </Routes>
  );
}

export function App() {
  return (
    <Suspense fallback={<main className="cmp-session-loading" role="status">Loading your workspace…</main>}>
      <AppRoutes />
    </Suspense>
  );
}

function AppRoutes() {
  const location = useLocation();
  const queryClient = useQueryClient();
  const isPublicAuthRoute = [
    "/",
    "/activate",
    "/register",
    "/forgot-password",
    "/resend-activation",
    "/reset-password",
    "/verify-email-change",
    "/login"
  ].includes(location.pathname);
  const userQuery = useQuery<CmpUser | null>({
    queryKey: ["auth", "me"],
    queryFn: getCurrentUser,
    enabled: !isPublicAuthRoute,
    retry: (failureCount, error) =>
      !(error instanceof ApiRequestError && error.status === 401) && failureCount < 1
  });
  useEffect(() => {
    const handleExpiredSession = () => {
      queryClient.removeQueries({ predicate: (query) => query.queryKey[0] !== "auth" });
      queryClient.setQueryData<CmpUser | null>(["auth", "me"], null);
    };
    window.addEventListener("cmp:session-expired", handleExpiredSession);
    return () => window.removeEventListener("cmp:session-expired", handleExpiredSession);
  }, [queryClient]);
  if (location.pathname === "/") return <WelcomePage />;
  if (location.pathname === "/activate") return <ActivationPage />;
  if (location.pathname === "/reset-password") return <PasswordResetPage />;
  if (location.pathname === "/verify-email-change") return <EmailChangeVerificationPage />;
  if (location.pathname === "/register") return <ClientRegistrationPage />;
  if (location.pathname === "/forgot-password") return <PasswordRecoveryPage />;
  if (location.pathname === "/resend-activation") return <PasswordRecoveryPage resendActivation />;
  if (location.pathname === "/login" && userQuery.data) {
    return <Navigate replace to={roleHomePath(userQuery.data)} />;
  }
  if (location.pathname === "/login") return <LoginPage />;
  if (userQuery.isPending) {
    return <main className="cmp-session-loading" role="status">Loading your secure workspace…</main>;
  }
  if (userQuery.error || !userQuery.data) {
    if (location.pathname !== "/login") return <Navigate replace to="/login" />;
    return <LoginPage authError={userQuery.error} />;
  }
  return <AuthenticatedRoutes user={userQuery.data} />;
}
