import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Search, UserPlus, Users, Wrench } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { Avatar } from "../../components/ui/avatar.js";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { useToast } from "../../components/ui/toast.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "../../components/ui/card.js";
import { apiDelete, apiGet, apiPatch, apiPost } from "../../services/cmp-api.js";
import type { CmpRole } from "../../services/cmp-api.js";
import { dateTime, ErrorNotice, PageHeading } from "../../components/feature-page.js";

type EmployeeStatus = "ACTIVE" | "INVITED" | "INVITATION_REVOKED" | "SUSPENDED";
type EmployeeRole = "ADMIN" | "MANAGER" | "WORKER" | "FIELD_WORKER";

interface Employee {
  id: string;
  employeeNumber: string;
  jobTitle: string | null;
  department: string | null;
  isActive: boolean;
  createdAt: string;
  user: {
    id: string;
    email: string;
    displayName: string;
    phone: string | null;
    status: EmployeeStatus;
    isOriginalSuperAdmin: boolean;
    role: { code: CmpRole };
  };
  _count?: { taskAssignments: number };
}

interface EmployeeAssignment {
  id: string;
  status: "ASSIGNED" | "ACCEPTED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
  instructions: string | null;
  dueAt: string | null;
  assignedAt: string;
  endedAt: string | null;
  complaint: {
    id: string;
    reference: string;
    title: string;
    status: string;
    priority: "LOW" | "NORMAL" | "HIGH" | "URGENT";
    clientProperty: { property: { name: string; code: string } };
  };
}

interface EmployeeDetail extends Employee {
  taskAssignments: EmployeeAssignment[];
  pendingAssignments: number;
  completedAssignments: number;
}

interface EmployeeListResult {
  employees: Employee[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

function statusVariant(status: EmployeeStatus): "success" | "warning" | "danger" {
  return status === "ACTIVE" ? "success" : status === "SUSPENDED" ? "danger" : "warning";
}

function label(value: string): string {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function EmployeeManagementPage({
  canManageInvitations = false,
  canInviteManagers = false,
  canInviteAdmins = false
}: {
  canManageInvitations?: boolean;
  canInviteManagers?: boolean;
  canInviteAdmins?: boolean;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [page, setPage] = useState(1);
  const [showInvite, setShowInvite] = useState(false);
  const params = new URLSearchParams();
  if (search.trim()) params.set("search", search.trim());
  if (status) params.set("status", status);
  params.set("page", String(page));
  params.set("pageSize", "25");
  const employeeQuery = useQuery({
    queryKey: ["admin-employees", search, status, page],
    queryFn: () => apiGet<{ data: EmployeeListResult }>(`/admin/employees?${params}`).then((result) => result.data)
  });
  const inviteMutation = useMutation({
    mutationFn: (input: {
      role: EmployeeRole;
      displayName: string;
      email: string;
      phone?: string;
      jobTitle?: string;
      department?: string;
    }) => apiPost<{ data: Employee }>("/admin/employees", input),
    onSuccess: async () => {
      toast({
        tone: "success",
        title: "Invitation email accepted",
        detail: "The email service accepted the message; delivery to the recipient's inbox is not confirmed."
      });
      setShowInvite(false);
      setPage(1);
      await queryClient.invalidateQueries({ queryKey: ["admin-employees"] });
    }
  });

  function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const submittedRole = String(form.get("role") ?? "");
    inviteMutation.mutate({
      role: submittedRole === "ADMIN" && canInviteAdmins
        ? "ADMIN"
        : submittedRole === "MANAGER" && canInviteManagers
          ? "MANAGER"
          : submittedRole === "FIELD_WORKER"
            ? "FIELD_WORKER"
            : "WORKER",
      displayName: String(form.get("displayName") ?? ""),
      email: String(form.get("email") ?? ""),
      phone: String(form.get("phone") ?? "") || undefined,
      jobTitle: String(form.get("jobTitle") ?? "") || undefined,
      department: String(form.get("department") ?? "") || undefined
    });
  }

  return (
    <>
      <PageHeading
        action={canManageInvitations
          ? (
          <Button onClick={() => setShowInvite((open) => !open)}>
            <UserPlus size={15} /> Invite team member
          </Button>
          )
          : undefined}
        description="Manage team profiles, account access, departments, and assigned work."
        eyebrow="PEOPLE MANAGEMENT"
        title="Team members"
      />
      <ErrorNotice error={employeeQuery.error ?? inviteMutation.error} />
      {showInvite && canManageInvitations
        ? <Card className="cmp-management-form-card">
            <CardHeader>
              <div><CardTitle>Invite a team member</CardTitle><CardDescription>They will receive an activation link before they can sign in.</CardDescription></div>
            </CardHeader>
            <CardContent>
              <form className="cmp-feature-form" onSubmit={invite}>
                <div className="cmp-form-grid">
                  <label>
                    Role
                    <select className="cmp-form-control" defaultValue="WORKER" name="role">
                      {canInviteAdmins ? <option value="ADMIN">Admin</option> : null}
                      {canInviteManagers ? <option value="MANAGER">Manager</option> : null}
                      <option value="WORKER">Worker</option>
                      <option value="FIELD_WORKER">Field worker</option>
                    </select>
                  </label>
                  <label>
                    Full name
                    <input className="cmp-form-control" maxLength={160} name="displayName" required />
                  </label>
                  <label>
                    Work email
                    <input className="cmp-form-control" maxLength={320} name="email" required type="email" />
                  </label>
                  <label>
                    Phone
                    <input className="cmp-form-control" maxLength={32} name="phone" type="tel" />
                  </label>
                  <label>
                    Job title
                    <input className="cmp-form-control" maxLength={100} name="jobTitle" placeholder="e.g. Electrician" />
                  </label>
                  <label>
                    Department
                    <input className="cmp-form-control" maxLength={100} name="department" placeholder="e.g. Electrical" />
                  </label>
                </div>
                <div className="cmp-form-actions">
                  <Button onClick={() => setShowInvite(false)} type="button" variant="outline">Cancel</Button>
                  <Button disabled={inviteMutation.isPending} type="submit">
                    {inviteMutation.isPending ? "Sending invitation..." : "Send invitation"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        : null}
      <Card className="cmp-filter-card">
        <CardContent className="cmp-feature-filters cmp-management-filters">
          <label className="cmp-filter-search">
            <span>Search employees</span>
            <span className="cmp-input-with-icon">
              <Search size={15} />
              <input
                className="cmp-form-control"
                onChange={(event) => {
                  setSearch(event.target.value);
                  setPage(1);
                }}
                placeholder="Name, email, employee number..."
                value={search}
              />
            </span>
          </label>
          <label>
            Account status
            <select className="cmp-form-control" onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }} value={status}>
              <option value="">All employees</option>
              <option value="ACTIVE">Active</option>
              <option value="INVITED">Invitation pending</option>
              <option value="SUSPENDED">Deactivated</option>
            </select>
          </label>
        </CardContent>
      </Card>
      <Card className="cmp-complaint-table-card">
        <CardHeader>
          <div><CardTitle>Staff directory</CardTitle><CardDescription>{employeeQuery.data?.pagination.total ?? 0} employees</CardDescription></div>
          <Users aria-hidden="true" className="cmp-muted-text" size={18} />
        </CardHeader>
        <CardContent className="flush">
          <div className="cmp-table-wrap">
            <table className="cmp-table cmp-feature-table">
              <thead>
                <tr><th>TEAM MEMBER</th><th>ROLE</th><th>DEPARTMENT</th><th>STATUS</th><th>ASSIGNMENTS</th><th>ADDED</th></tr>
              </thead>
              <tbody>
                {(employeeQuery.data?.employees ?? []).map((employee) => (
                  <tr key={employee.id}>
                    <td>
                      <Link className="cmp-management-person" to={`/employees/${employee.id}`}>
                        <Avatar initials={employee.user.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("")} tone="teal" />
                        <span><strong>{employee.user.displayName}</strong><small>{employee.user.email}</small></span>
                      </Link>
                    </td>
                    <td>{label(employee.user.role.code)}</td>
                    <td>{employee.department || "—"}<small>{employee.jobTitle || employee.employeeNumber}</small></td>
                    <td><Badge variant={statusVariant(employee.user.status)}>{label(employee.user.status)}</Badge></td>
                    <td>{employee._count?.taskAssignments ?? 0}</td>
                    <td>{dateTime(employee.createdAt)}</td>
                  </tr>
                ))}
                {!employeeQuery.isPending && employeeQuery.data?.employees.length === 0
                  ? <tr><td className="cmp-empty-cell" colSpan={6}>No team members match your search.</td></tr>
                  : null}
              </tbody>
            </table>
          </div>
          <div className="cmp-feature-pagination">
            <span>Page {employeeQuery.data?.pagination.page ?? 1} of {employeeQuery.data?.pagination.totalPages || 1}</span>
            <div>
              <Button aria-label="Previous page" disabled={page <= 1 || employeeQuery.isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))} size="sm" variant="outline"><ChevronLeft size={14} /> Previous</Button>
              <Button aria-label="Next page" disabled={!employeeQuery.data?.pagination.totalPages || page >= employeeQuery.data.pagination.totalPages || employeeQuery.isFetching} onClick={() => setPage((current) => current + 1)} size="sm" variant="outline">Next <ChevronRight size={14} /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

export function EmployeeDetailPage({
  canManageRoles = false,
  canEditProfile = false,
  canManageStatus = false,
  canManageInvitations = false,
  canManagePermissions = false,
  canManageSessions = false,
  canManageAdmins = false
}: {
  canManageRoles?: boolean;
  canEditProfile?: boolean;
  canManageStatus?: boolean;
  canManageInvitations?: boolean;
  canManagePermissions?: boolean;
  canManageSessions?: boolean;
  canManageAdmins?: boolean;
}) {
  const { employeeId = "" } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const employeeQuery = useQuery({
    queryKey: ["admin-employee", employeeId],
    queryFn: () => apiGet<{ data: EmployeeDetail }>(`/admin/employees/${employeeId}`).then((result) => result.data),
    enabled: Boolean(employeeId)
  });
  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["admin-employee", employeeId] }),
      queryClient.invalidateQueries({ queryKey: ["admin-employees"] })
    ]);
  };
  const profileMutation = useMutation({
    mutationFn: (input: { displayName: string; phone: string | null; jobTitle: string | null; department: string | null }) =>
      apiPatch(`/admin/employees/${employeeId}`, input),
    onSuccess: async () => { toast({ tone: "success", title: "Employee profile updated" }); await invalidate(); }
  });
  const statusMutation = useMutation({
    mutationFn: (status: "ACTIVE" | "SUSPENDED") =>
      apiPatch(`/admin/employees/${employeeId}/status`, { status }),
    onSuccess: async () => { toast({ tone: "success", title: "Employee access updated" }); await invalidate(); }
  });
  const activationMutation = useMutation({
    mutationFn: () => apiPost(`/admin/employees/${employeeId}/activation`, {}),
    onSuccess: async () => {
      toast({
        tone: "success",
        title: "Invitation email accepted",
        detail: "The email service accepted the message; delivery to the recipient's inbox is not confirmed."
      });
      await invalidate();
    }
  });
  const revokeInvitationMutation = useMutation({
    mutationFn: () => apiDelete(`/admin/employees/${employeeId}/activation`),
    onSuccess: async () => { toast({ tone: "success", title: "Invitation revoked" }); await invalidate(); }
  });
  const roleMutation = useMutation({
    mutationFn: (role: EmployeeRole) => apiPatch(`/admin/employees/${employeeId}/role`, { role }),
    onSuccess: async () => { toast({ tone: "success", title: "Employee role updated" }); await invalidate(); }
  });
  const sessionsMutation = useMutation({
    mutationFn: () => apiDelete<{ data: { revokedSessions: number } }>(`/admin/employees/${employeeId}/sessions`),
    onSuccess: async (result) => {
      toast({ tone: "success", title: `${result.data.revokedSessions} active session${result.data.revokedSessions === 1 ? "" : "s"} revoked` });
      await invalidate();
    }
  });

  function updateProfile(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    profileMutation.mutate({
      displayName: String(form.get("displayName") ?? ""),
      phone: String(form.get("phone") ?? "") || null,
      jobTitle: String(form.get("jobTitle") ?? "") || null,
      department: String(form.get("department") ?? "") || null
    });
  }

  if (employeeQuery.isPending) return <div className="cmp-feature-loading">Loading employee profile…</div>;
  const employee = employeeQuery.data;
  if (!employee || employeeQuery.error) {
    return <><Link className="cmp-back-link" to="/employees">← Back to employees</Link><ErrorNotice error={employeeQuery.error ?? new Error("Employee not found.")} /></>;
  }

  const activeAssignments = employee.taskAssignments.filter(
    (assignment) => assignment.endedAt === null && ["ASSIGNED", "ACCEPTED", "IN_PROGRESS"].includes(assignment.status)
  );
  const completedAssignments = employee.taskAssignments.filter((assignment) => assignment.status === "COMPLETED");
  const canManageThisAdmin = !employee.user.isOriginalSuperAdmin &&
    (employee.user.role.code !== "ADMIN" || canManageAdmins);

  return (
    <>
      <div className="cmp-detail-back-row"><Link className="cmp-back-link" to="/employees">← Back to employees</Link><Badge variant={statusVariant(employee.user.status)}>{label(employee.user.status)}</Badge></div>
      <PageHeading
        action={canManagePermissions && canManageThisAdmin ? <Link className="cmp-access-profile-link" to={`/access-control?employeeId=${employee.id}`}>Manage permissions</Link> : undefined}
        description={`${employee.employeeNumber} · ${employee.user.email}`}
        eyebrow={label(employee.user.role.code).toUpperCase()}
        title={employee.user.displayName}
      />
      {[profileMutation.error, statusMutation.error, activationMutation.error, revokeInvitationMutation.error, roleMutation.error, sessionsMutation.error].filter(Boolean).map((error, index) => <ErrorNotice error={error} key={index} />)}
      <div className="cmp-management-summary">
        <Card><CardContent className="cmp-management-stat"><span><Wrench size={16} /> Pending tasks</span><strong>{employee.pendingAssignments}</strong></CardContent></Card>
        <Card><CardContent className="cmp-management-stat"><span><Users size={16} /> Completed tasks</span><strong>{employee.completedAssignments}</strong></CardContent></Card>
      </div>
      <div className="cmp-management-detail-grid">
        <Card>
          <CardHeader><div><CardTitle>Employee profile</CardTitle><CardDescription>Update the team directory details.</CardDescription></div></CardHeader>
          <CardContent>
            <form className="cmp-feature-form" onSubmit={updateProfile}>
              <label>Full name<input className="cmp-form-control" defaultValue={employee.user.displayName} disabled={!canEditProfile || !canManageThisAdmin} maxLength={160} name="displayName" required /></label>
              <label>Phone<input className="cmp-form-control" defaultValue={employee.user.phone ?? ""} disabled={!canEditProfile || !canManageThisAdmin} maxLength={32} name="phone" type="tel" /></label>
              <label>Job title<input className="cmp-form-control" defaultValue={employee.jobTitle ?? ""} disabled={!canEditProfile || !canManageThisAdmin} maxLength={100} name="jobTitle" /></label>
              <label>Department<input className="cmp-form-control" defaultValue={employee.department ?? ""} disabled={!canEditProfile || !canManageThisAdmin} maxLength={100} name="department" /></label>
              {canEditProfile && canManageThisAdmin ? <Button disabled={profileMutation.isPending} type="submit">{profileMutation.isPending ? "Saving..." : "Save profile"}</Button> : null}
            </form>
          </CardContent>
        </Card>
        {canManageRoles && canManageThisAdmin
          ? <Card>
              <CardHeader><div><CardTitle>Employee role</CardTitle><CardDescription>Role changes apply immediately and revoke existing sessions.</CardDescription></div></CardHeader>
              <CardContent>
                <form
                  className="cmp-feature-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    const roleValue = form.get("role");
                    if (
                      roleValue !== "ADMIN" &&
                      roleValue !== "MANAGER" &&
                      roleValue !== "WORKER" &&
                      roleValue !== "FIELD_WORKER"
                    ) return;
                    if (roleValue === "ADMIN" && !canManageAdmins) return;
                    if (window.confirm(`Change ${employee.user.displayName}'s role to ${label(roleValue)}?`)) {
                      roleMutation.mutate(roleValue);
                    }
                  }}
                >
                  <label>
                    Role
                    <select className="cmp-form-control" defaultValue={employee.user.role.code} name="role">
                      {canManageAdmins ? <option value="ADMIN">Admin</option> : null}
                      <option value="MANAGER">Manager</option>
                      <option value="WORKER">Worker</option>
                      <option value="FIELD_WORKER">Field worker</option>
                    </select>
                  </label>
                  <Button disabled={roleMutation.isPending} type="submit">
                    {roleMutation.isPending ? "Saving..." : "Update role"}
                  </Button>
                </form>
              </CardContent>
            </Card>
          : null}
        <Card>
          <CardHeader><div><CardTitle>Account access</CardTitle><CardDescription>Deactivation is blocked while active tasks remain assigned.</CardDescription></div></CardHeader>
          <CardContent className="cmp-action-stack">
            <p className="cmp-management-account">
              {employee.user.status === "INVITED"
                ? "This employee has not activated their account."
                : employee.user.status === "INVITATION_REVOKED"
                  ? "This employee's invitation was revoked and cannot be used."
                  : employee.user.status === "ACTIVE"
                    ? "This employee can sign in and work on tasks."
                    : "This employee's access is suspended."}
            </p>
            {employee.user.status === "INVITED" || employee.user.status === "INVITATION_REVOKED"
              ? canManageInvitations && canManageThisAdmin
                ? <div className="cmp-action-stack">
                  <Button disabled={activationMutation.isPending} onClick={() => activationMutation.mutate()} variant="outline">
                    {activationMutation.isPending ? "Sending..." : employee.user.status === "INVITED" ? "Resend invitation" : "Send a new invitation"}
                  </Button>
                  {employee.user.status === "INVITED"
                    ? <Button
                        disabled={revokeInvitationMutation.isPending}
                        onClick={() => {
                          if (window.confirm(`Revoke the pending invitation for ${employee.user.displayName}?`)) {
                            revokeInvitationMutation.mutate();
                          }
                        }}
                        variant="outline"
                      >
                        {revokeInvitationMutation.isPending ? "Revoking..." : "Revoke invitation"}
                      </Button>
                    : null}
                </div>
                : null
              : canManageStatus && canManageThisAdmin ? <Button
                  disabled={statusMutation.isPending}
                  onClick={() => {
                    const nextStatus = employee.user.status === "ACTIVE" ? "SUSPENDED" : "ACTIVE";
                    const action = nextStatus === "SUSPENDED" ? "deactivate" : "reactivate";
                    if (window.confirm(`Are you sure you want to ${action} ${employee.user.displayName}?`)) {
                      statusMutation.mutate(nextStatus);
                    }
                  }}
                  variant={employee.user.status === "ACTIVE" ? "outline" : "secondary"}
                >
                  {employee.user.status === "ACTIVE" ? "Deactivate employee" : "Activate employee"}
                </Button> : null}
            {canManageSessions && canManageThisAdmin && employee.user.status === "ACTIVE"
              ? <Button
                  disabled={sessionsMutation.isPending}
                  onClick={() => {
                    if (window.confirm(`Revoke all active sessions for ${employee.user.displayName}? They will need to sign in again.`)) {
                      sessionsMutation.mutate();
                    }
                  }}
                  variant="outline"
                >
                  {sessionsMutation.isPending ? "Revoking sessions..." : "Revoke active sessions"}
                </Button>
              : null}
          </CardContent>
        </Card>
      </div>
      <Card className="cmp-complaint-table-card">
        <CardHeader><div><CardTitle>Pending assignments</CardTitle><CardDescription>Active work assigned to this employee.</CardDescription></div></CardHeader>
        <CardContent className="flush"><AssignmentTable assignments={activeAssignments} emptyText="No active assignments." /></CardContent>
      </Card>
      <Card className="cmp-complaint-table-card">
        <CardHeader><div><CardTitle>Completed tasks</CardTitle><CardDescription>Resolved work and assignment history.</CardDescription></div></CardHeader>
        <CardContent className="flush"><AssignmentTable assignments={completedAssignments} emptyText="No completed tasks yet." /></CardContent>
      </Card>
    </>
  );
}

function AssignmentTable({ assignments, emptyText }: { assignments: EmployeeAssignment[]; emptyText: string }) {
  return (
    <div className="cmp-table-wrap">
      <table className="cmp-table cmp-feature-table">
        <thead><tr><th>TASK</th><th>PROPERTY</th><th>STATUS</th><th>PRIORITY</th><th>DEADLINE</th><th>ASSIGNED</th></tr></thead>
        <tbody>
          {assignments.map((assignment) => (
            <tr key={assignment.id}>
              <td><Link className="cmp-feature-complaint-link" to={`/complaints/${assignment.complaint.id}`}><strong>{assignment.complaint.title}</strong><span>{assignment.complaint.reference}</span></Link></td>
              <td>{assignment.complaint.clientProperty.property.name}<small>{assignment.complaint.clientProperty.property.code}</small></td>
              <td><Badge variant={assignment.status === "COMPLETED" ? "success" : "primary"}>{label(assignment.status)}</Badge></td>
              <td><Badge variant={assignment.priority === "URGENT" || assignment.priority === "HIGH" ? "danger" : "outline"}>{assignment.priority}</Badge></td>
              <td>{assignment.dueAt ? dateTime(assignment.dueAt) : "—"}</td>
              <td>{dateTime(assignment.assignedAt)}</td>
            </tr>
          ))}
          {assignments.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={6}>{emptyText}</td></tr> : null}
        </tbody>
      </table>
    </div>
  );
}
