import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Clock3, LockKeyhole, RotateCcw, ShieldCheck, Users } from "lucide-react";
import { Link, useSearchParams } from "react-router-dom";
import { useState } from "react";
import type { LucideIcon } from "lucide-react";
import { Button } from "../../components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card.js";
import { GlassTabs } from "../../components/ui/glass-tabs.js";
import { useToast } from "../../components/ui/toast.js";
import {
  dateTime,
  dateTimeLocalToIso,
  ErrorNotice,
  PageHeading
} from "../../components/feature-page.js";
import { apiDelete, apiGet, apiPatch, apiPost, apiPut } from "../../services/cmp-api.js";
import type { CmpRole, CmpUser } from "../../services/cmp-api.js";

type AccessTab =
  | "Role Management"
  | "Permission Management"
  | "Employee Permissions"
  | "Access History"
  | "Security Settings";

interface PermissionRow {
  id: string;
  module: string;
  action: string;
  description: string;
  granted: boolean;
}

interface ManagedRole {
  id: string;
  code: CmpRole;
  name: string;
  permissions: Array<{ granted: boolean; permission: PermissionRow }>;
}

interface Overview {
  summary: {
    totalRoles: number;
    totalEmployees: number;
    activeAccounts: number;
    suspendedAccounts: number;
    pendingInvitations: number;
  };
  roles: ManagedRole[];
}

interface EmployeeRow {
  id: string;
  user: {
    id: string;
    displayName: string;
    email: string;
    isOriginalSuperAdmin: boolean;
    role: { code: CmpRole };
  };
}

interface EmployeePermissions {
  employee: EmployeeRow;
  permissions: Array<PermissionRow & {
    roleGranted: boolean;
    effective: boolean;
    override: null | { granted: boolean; expiresAt: string | null; reason: string | null; grantedBy: string };
  }>;
}

interface AuditEntry {
  id: string;
  action: string;
  entityType: string;
  entityId: string;
  changes: Record<string, unknown> | null;
  createdAt: string;
  actorUser: { id: string; displayName: string; email: string } | null;
}

const tabs: AccessTab[] = [
  "Role Management",
  "Permission Management",
  "Employee Permissions",
  "Access History",
  "Security Settings"
];
const tabItems = tabs.map((tab) => ({ value: tab, label: tab }));
const roles: CmpRole[] = ["ADMIN", "CLIENT", "MANAGER", "WORKER", "FIELD_WORKER"];
const roleDescriptions: Record<CmpRole, string> = {
  ADMIN: "Organization-wide administration. Admin role grants are protected by the original Super Admin.",
  CLIENT: "Personal complaints, invoices, violations, and account records only.",
  MANAGER: "Complaint operations, employee oversight, and maintenance assignment.",
  WORKER: "Assigned maintenance tasks and completion evidence.",
  FIELD_WORKER: "Field inspections, violation reports, and evidence."
};

function title(value: string): string {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function OverviewCard({ label, value, icon: Icon }: { label: string; value: number; icon: LucideIcon }) {
  return (
    <Card>
      <CardContent className="cmp-management-stat">
        <span><Icon aria-hidden="true" size={16} /> {label}</span>
        <strong>{value}</strong>
      </CardContent>
    </Card>
  );
}

export function AccessControlPage({ user }: { user: CmpUser }) {
  const [activeTab, setActiveTab] = useState<AccessTab>("Role Management");
  const [roleCode, setRoleCode] = useState<CmpRole>("MANAGER");
  const [searchParams] = useSearchParams();
  const [employeeId, setEmployeeId] = useState(searchParams.get("employeeId") ?? "");
  const [grantExpiry, setGrantExpiry] = useState("");
  const [grantReason, setGrantReason] = useState("");
  const queryClient = useQueryClient();
  const toast = useToast();
  const overviewQuery = useQuery({
    queryKey: ["access-control-overview"],
    queryFn: () => apiGet<{ data: Overview }>("/admin/access-control").then((result) => result.data)
  });
  const employeeQuery = useQuery({
    queryKey: ["admin-employees", "access-control"],
    queryFn: () => apiGet<{ data: { employees: EmployeeRow[] } }>("/admin/employees?page=1&pageSize=100")
      .then((result) => result.data.employees.filter((employee) =>
        !employee.user.isOriginalSuperAdmin &&
        (user.isOriginalSuperAdmin || employee.user.role.code !== "ADMIN")
      )),
    enabled: activeTab === "Employee Permissions"
  });
  const employeePermissionsQuery = useQuery({
    queryKey: ["employee-permissions", employeeId],
    queryFn: () => apiGet<{ data: EmployeePermissions }>(`/admin/access-control/employees/${employeeId}/permissions`)
      .then((result) => result.data),
    enabled: activeTab === "Employee Permissions" && Boolean(employeeId)
  });
  const historyQuery = useQuery({
    queryKey: ["access-control-history"],
    queryFn: () => apiGet<{ data: { entries: AuditEntry[]; pagination: { total: number } } }>(
      "/admin/access-control/history?page=1&pageSize=50"
    ).then((result) => result.data),
    enabled: activeTab === "Access History"
  });
  const refreshAccessData = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["access-control-overview"] }),
      queryClient.invalidateQueries({ queryKey: ["employee-permissions"] }),
      queryClient.invalidateQueries({ queryKey: ["access-control-history"] }),
      queryClient.invalidateQueries({ queryKey: ["auth", "me"] })
    ]);
  };
  const rolePermissionMutation = useMutation({
    mutationFn: (input: { role: CmpRole; module: string; action: string; granted: boolean }) =>
      apiPatch(`/admin/access-control/roles/${input.role}/permissions`, input),
    onSuccess: async () => { await refreshAccessData(); }
  });
  const restoreRoleMutation = useMutation({
    mutationFn: (role: CmpRole) => apiPost(`/admin/access-control/roles/${role}/restore-defaults`, {}),
    onSuccess: async () => {
      toast({ tone: "success", title: "Role defaults restored" });
      await refreshAccessData();
    }
  });
  const userPermissionMutation = useMutation({
    mutationFn: (input: { id: string; module: string; action: string; granted: boolean }) =>
      apiPut(`/admin/access-control/employees/${employeeId}/permissions`, {
        module: input.module,
        action: input.action,
        granted: input.granted,
        expiresAt: input.granted && grantExpiry ? dateTimeLocalToIso(grantExpiry) : null,
        reason: grantReason.trim() || undefined
      }),
    onSuccess: async () => {
      toast({ tone: "success", title: "Employee permission updated" });
      await refreshAccessData();
    }
  });
  const restoreUserPermissionMutation = useMutation({
    mutationFn: (permissionId: string) =>
      apiDelete(`/admin/access-control/employees/${employeeId}/permissions/${permissionId}`),
    onSuccess: async () => {
      toast({ tone: "success", title: "Role default restored" });
      await refreshAccessData();
    }
  });
  const selectedRole = overviewQuery.data?.roles.find((role) => role.code === roleCode);
  const selectedEmployee = employeePermissionsQuery.data;
  const error = overviewQuery.error
    ?? employeeQuery.error
    ?? employeePermissionsQuery.error
    ?? historyQuery.error
    ?? rolePermissionMutation.error
    ?? restoreRoleMutation.error
    ?? userPermissionMutation.error
    ?? restoreUserPermissionMutation.error;

  return (
    <>
      <PageHeading
        description="Configure role grants, individual employee access, and review security changes."
        eyebrow="ADMINISTRATION"
        title="Access Control"
      />
      <ErrorNotice error={error} />
      <div className="cmp-management-summary cmp-access-summary">
        <OverviewCard icon={ShieldCheck} label="Total roles" value={overviewQuery.data?.summary.totalRoles ?? 0} />
        <OverviewCard icon={Users} label="Total employees" value={overviewQuery.data?.summary.totalEmployees ?? 0} />
        <OverviewCard icon={LockKeyhole} label="Active accounts" value={overviewQuery.data?.summary.activeAccounts ?? 0} />
        <OverviewCard icon={LockKeyhole} label="Suspended accounts" value={overviewQuery.data?.summary.suspendedAccounts ?? 0} />
        <OverviewCard icon={Clock3} label="Pending invitations" value={overviewQuery.data?.summary.pendingInvitations ?? 0} />
      </div>
      <GlassTabs
        id="access-control"
        items={tabItems}
        label="Access control sections"
        onValueChange={(tab) => setActiveTab(tab as AccessTab)}
        value={activeTab}
      />
      <div
        aria-labelledby={`access-control-tab-${tabs.indexOf(activeTab)}`}
        className="cmp-glass-tab-panel"
        id="access-control-panel"
        role="tabpanel"
        tabIndex={0}
      >
      {activeTab === "Role Management" ? (
        <>
          <div className="cmp-access-role-grid">
            {roles.map((role) => {
              const data = overviewQuery.data?.roles.find((item) => item.code === role);
              const grantedCount = data?.permissions.filter((item) => item.granted).length ?? 0;
              return (
                <Card key={role}>
                  <CardHeader>
                    <div><CardTitle>{title(role)}</CardTitle><CardDescription>{grantedCount} granted permission actions</CardDescription></div>
                  </CardHeader>
                  <CardContent className="cmp-access-role-content">
                    <p>{roleDescriptions[role]}</p>
                    <Button onClick={() => { setRoleCode(role); setActiveTab("Permission Management"); }} size="sm" variant="outline">
                      Configure permissions
                    </Button>
                  </CardContent>
                </Card>
              );
            })}
          </div>
          <p className="cmp-access-note">Employee role assignments are managed from the <Link className="cmp-back-link" to="/employees">Employee Management</Link> directory.</p>
        </>
      ) : null}
      {activeTab === "Permission Management" ? (
        <Card>
          <CardHeader>
            <div><CardTitle>Role permissions</CardTitle><CardDescription>Changes are enforced by the API on every protected request.</CardDescription></div>
            <div className="cmp-access-role-actions">
              <select aria-label="Select role" className="cmp-form-control" onChange={(event) => setRoleCode(event.target.value as CmpRole)} value={roleCode}>
                {roles.map((role) => <option key={role} value={role}>{title(role)}</option>)}
              </select>
              <Button
                disabled={restoreRoleMutation.isPending || (roleCode === "ADMIN" && !user.isOriginalSuperAdmin)}
                onClick={() => {
                  if (window.confirm(`Restore the default permission set for ${title(roleCode)}?`)) {
                    restoreRoleMutation.mutate(roleCode);
                  }
                }}
                size="sm"
                variant="outline"
              >
                <RotateCcw size={14} /> Restore defaults
              </Button>
            </div>
          </CardHeader>
          <CardContent>
            {roleCode === "ADMIN" ? <p className="cmp-access-note">The original Super Admin’s role is protected; other Admins cannot alter the Admin permission set.</p> : null}
            <div className="cmp-table-wrap cmp-access-table-wrap">
              <table className="cmp-table cmp-feature-table cmp-access-table">
                <thead><tr><th>MODULE</th>{["VIEW", "CREATE", "EDIT", "DELETE", "APPROVE", "ASSIGN", "VERIFY", "EXPORT", "MANAGE"].map((action) => <th key={action}>{title(action)}</th>)}</tr></thead>
                <tbody>
                  {[...new Set(selectedRole?.permissions.map(({ permission }) => permission.module) ?? [])].map((module) => (
                    <tr key={module}>
                      <td><strong>{title(module)}</strong></td>
                      {["VIEW", "CREATE", "EDIT", "DELETE", "APPROVE", "ASSIGN", "VERIFY", "EXPORT", "MANAGE"].map((action) => {
                        const entry = selectedRole?.permissions.find(({ permission }) => permission.module === module && permission.action === action);
                        return (
                          <td key={action}>
                            {entry ? (
                              <input
                                aria-label={`${title(roleCode)} ${title(module)} ${title(action)}`}
                                checked={entry.granted}
                                disabled={rolePermissionMutation.isPending || (roleCode === "ADMIN" && !user.isOriginalSuperAdmin)}
                                onChange={(event) => rolePermissionMutation.mutate({
                                  role: roleCode,
                                  module,
                                  action,
                                  granted: event.target.checked
                                })}
                                type="checkbox"
                              />
                            ) : "—"}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}
      {activeTab === "Employee Permissions" ? (
        <Card>
          <CardHeader><div><CardTitle>Individual employee permissions</CardTitle><CardDescription>Overrides are auditable, may expire, and cannot exceed the granting admin’s authority.</CardDescription></div></CardHeader>
          <CardContent className="cmp-access-employee-content">
            <label className="cmp-access-employee-select">
              Employee
              <select className="cmp-form-control" onChange={(event) => setEmployeeId(event.target.value)} value={employeeId}>
                <option value="">Select an employee</option>
                {(employeeQuery.data ?? []).map((employee) => (
                  <option key={employee.id} value={employee.id}>{employee.user.displayName} — {title(employee.user.role.code)}</option>
                ))}
              </select>
            </label>
            {selectedEmployee ? (
              <>
                <div className="cmp-access-employee-heading">
                  <div><strong>{selectedEmployee.employee.user.displayName}</strong><span>{title(selectedEmployee.employee.user.role.code)} · {selectedEmployee.employee.user.email}</span></div>
                  <Link className="cmp-back-link" to={`/employees/${selectedEmployee.employee.id}`}>Open employee profile</Link>
                </div>
                <div className="cmp-access-temp-fields">
                  <label>Temporary grant expiry<input className="cmp-form-control" onChange={(event) => setGrantExpiry(event.target.value)} type="datetime-local" value={grantExpiry} /></label>
                  <label>Reason<input className="cmp-form-control" maxLength={500} onChange={(event) => setGrantReason(event.target.value)} placeholder="Why is this override needed?" value={grantReason} /></label>
                </div>
                <div className="cmp-access-employee-permissions">
                  {selectedEmployee.permissions.map((permission) => (
                    <div className="cmp-access-employee-permission" key={permission.id}>
                      <div>
                        <strong>{title(permission.module)} · {title(permission.action)}</strong>
                        <span>
                          Role default: {permission.roleGranted ? "Granted" : "Not granted"} · Effective: {permission.effective ? "Granted" : "Not granted"}
                          {permission.override?.expiresAt ? ` · Expires ${dateTime(permission.override.expiresAt)}` : ""}
                        </span>
                      </div>
                      <label className="cmp-access-switch">
                        <input
                          aria-label={`${permission.effective ? "Revoke" : "Grant"} ${title(permission.module)} ${title(permission.action)} for ${selectedEmployee.employee.user.displayName}`}
                          checked={permission.effective}
                          disabled={userPermissionMutation.isPending}
                          onChange={(event) => userPermissionMutation.mutate({
                            id: permission.id,
                            module: permission.module,
                            action: permission.action,
                            granted: event.target.checked
                          })}
                          type="checkbox"
                        />
                        <span>{permission.effective ? "Allowed" : "Denied"}</span>
                      </label>
                      {permission.override ? (
                        <Button
                          aria-label={`Restore role default for ${title(permission.module)} ${title(permission.action)}`}
                          disabled={restoreUserPermissionMutation.isPending}
                          onClick={() => restoreUserPermissionMutation.mutate(permission.id)}
                          size="sm"
                          variant="outline"
                        >
                          Restore
                        </Button>
                      ) : null}
                    </div>
                  ))}
                </div>
              </>
            ) : employeeId && employeePermissionsQuery.isPending
              ? <p className="cmp-muted-text">Loading employee permissions…</p>
              : <p className="cmp-muted-text">Select a team member to review effective permissions and overrides.</p>}
          </CardContent>
        </Card>
      ) : null}
      {activeTab === "Access History" ? (
        <Card>
          <CardHeader><div><CardTitle>Access history</CardTitle><CardDescription>Role changes, permission changes, account status changes, and denied requests.</CardDescription></div></CardHeader>
          <CardContent className="flush">
            <div className="cmp-table-wrap">
              <table className="cmp-table cmp-feature-table">
                <thead><tr><th>EVENT</th><th>ACTOR</th><th>TARGET</th><th>DETAILS</th><th>WHEN</th></tr></thead>
                <tbody>
                  {(historyQuery.data?.entries ?? []).map((entry) => (
                    <tr key={entry.id}>
                      <td>{title(entry.action)}</td>
                      <td>{entry.actorUser?.displayName ?? "System"}</td>
                      <td>{entry.entityType} · {entry.entityId.slice(0, 8)}</td>
                      <td><code>{JSON.stringify(entry.changes ?? {})}</code></td>
                      <td>{dateTime(entry.createdAt)}</td>
                    </tr>
                  ))}
                  {historyQuery.data?.entries.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={5}>No access events have been recorded yet.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}
      {activeTab === "Security Settings" ? (
        <div className="cmp-access-role-grid">
          <Card>
            <CardHeader><div><CardTitle>Protected administrator accounts</CardTitle><CardDescription>Privilege boundaries</CardDescription></div></CardHeader>
            <CardContent className="cmp-access-role-content">
              <p>The original Super Admin bypasses permission overrides and cannot be suspended or demoted. Other admins cannot change Admin-role grants.</p>
              <p>Public registration creates Client accounts only. Employee role changes are admin-only and cannot target the acting employee.</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Session and audit controls</CardTitle><CardDescription>Immediate effect</CardDescription></div></CardHeader>
            <CardContent className="cmp-access-role-content">
              <p>Suspensions and role changes revoke refresh sessions. Permission updates are checked from the database for each protected API request.</p>
              <p>Access history is append-only from the application interface and scoped to this organization.</p>
            </CardContent>
          </Card>
        </div>
      ) : null}
      </div>
    </>
  );
}
