import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  Bell,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileBarChart2,
  FileText,
  ShieldAlert,
  Users,
  Wrench
} from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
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
import type { CmpRole, CmpUser } from "../../services/cmp-api.js";
import { apiGet, apiPatch, apiPost } from "../../services/cmp-api.js";
import {
  dateTime,
  ErrorNotice,
  PageHeading
} from "../../components/feature-page.js";

interface Pagination {
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

interface ComplaintRow {
  id: string;
  reference: string;
  title: string;
  status: string;
  priority: string;
  createdAt: string;
  category: { name: string };
  clientProperty: {
    property: { code: string; name: string; city?: string };
    clientProfile: { user: { displayName: string; email?: string } };
  };
  assignments?: Array<{
    id: string;
    status: string;
    dueAt: string | null;
    employeeProfile: { user: { displayName: string } };
  }>;
}

interface ComplaintListResult {
  complaints: ComplaintRow[];
  pagination: Pagination;
}

interface DashboardResult {
  complaintCount: number;
  openComplaintCount: number;
  activeClientCount: number;
  activeStaffCount: number;
  complaintStatusCounts: Array<{ status: string; count: number }>;
  violationStatusCounts: Array<{ status: string; count: number }>;
}

interface ViolationReport {
  period: { startDate: string | null; endDate: string | null };
  totals: {
    violations: number;
    overdue: number;
    warnings: number;
    activeAppeals: number;
    finesProposed: number;
    finesApproved: number;
    fineAmount: string;
    collectedAmount: string;
    outstandingFineAmount: string;
  };
  categoryCounts: Array<{ name: string; count: number }>;
  statusCounts: Array<{ name: string; count: number }>;
  propertyCounts: Array<{ name: string; count: number }>;
  monthlyCounts: Array<{ month: string; count: number }>;
  currency: string;
}

interface ClientRow {
  id: string;
  displayName: string;
  email: string;
  phone: string | null;
  status: "ACTIVE" | "INVITED" | "SUSPENDED";
  createdAt: string;
  clientProfile: {
    clientNumber: string;
    clientProperties: Array<{
      isPrimary: boolean;
      property: { id: string; code: string; name: string; city: string };
    }>;
  };
}

interface NotificationRow {
  id: string;
  title: string;
  body: string;
  resourceType: string | null;
  resourceId: string | null;
  readAt: string | null;
  createdAt: string;
}

function label(value: string): string {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function statusVariant(status: string): "success" | "warning" | "danger" | "primary" | "outline" {
  if (["CLOSED", "VERIFIED", "RESOLVED", "ACTIVE", "COMPLETED"].includes(status)) return "success";
  if (["REJECTED", "SUSPENDED"].includes(status)) return "danger";
  if (["IN_PROGRESS", "ASSIGNED", "ACCEPTED"].includes(status)) return "primary";
  if (["UNDER_REVIEW", "REOPENED", "INVITED"].includes(status)) return "warning";
  return "outline";
}

function LoadingCards({ count = 4 }: { count?: number }) {
  return (
    <div aria-label="Loading workspace data" className="cmp-stat-grid" role="status">
      {Array.from({ length: count }, (_, index) => (
        <div className="cmp-stat-card cmp-skeleton-card" key={index}>
          <span className="cmp-skeleton cmp-skeleton-label" />
          <span className="cmp-skeleton cmp-skeleton-value" />
          <span className="cmp-skeleton cmp-skeleton-caption" />
        </div>
      ))}
    </div>
  );
}

function SummaryCard({
  title,
  value,
  detail,
  icon: Icon,
  tone = "blue"
}: {
  title: string;
  value: string | number;
  detail: string;
  icon: LucideIcon;
  tone?: "blue" | "teal" | "amber" | "green";
}) {
  return (
    <Card className="cmp-stat-card">
      <div className="cmp-stat-top">
        <span className="cmp-stat-title">{title}</span>
        <span className={`cmp-stat-icon ${tone}`}><Icon aria-hidden="true" size={16} /></span>
      </div>
      <p className="cmp-stat-value">{value}</p>
      <div className="cmp-stat-bottom">{detail}</div>
    </Card>
  );
}

function StatusBadge({ status }: { status: string }) {
  return <Badge variant={statusVariant(status)}>{label(status)}</Badge>;
}

function EmptyState({
  title,
  description,
  action
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="cmp-workspace-empty">
      <span className="cmp-workspace-empty-icon"><ClipboardList aria-hidden="true" size={20} /></span>
      <strong>{title}</strong>
      <p>{description}</p>
      {action}
    </div>
  );
}

export function AdminDashboardPage() {
  const dashboard = useQuery({
    queryKey: ["admin-dashboard"],
    queryFn: () => apiGet<{ data: DashboardResult }>("/admin/dashboard").then((result) => result.data),
    staleTime: 30_000
  });
  const recent = useQuery({
    queryKey: ["admin-dashboard-recent-complaints"],
    queryFn: () => apiGet<{ data: ComplaintListResult }>("/admin/complaints?page=1&pageSize=5")
      .then((result) => result.data),
    staleTime: 30_000
  });

  return (
    <>
      <PageHeading
        description="A live overview of maintenance activity across your organization."
        eyebrow="ADMIN WORKSPACE"
        title="Dashboard"
      />
      {dashboard.isPending ? <LoadingCards /> : null}
      <ErrorNotice error={dashboard.error ?? recent.error} />
      {dashboard.data
        ? <div className="cmp-stat-grid">
            <SummaryCard detail="All recorded requests" icon={ClipboardList} title="Complaints" value={dashboard.data.complaintCount} />
            <SummaryCard detail="Not closed or rejected" icon={ArrowDownRight} title="Open complaints" tone="amber" value={dashboard.data.openComplaintCount} />
            <SummaryCard detail="Active organization accounts" icon={Users} title="Clients" tone="teal" value={dashboard.data.activeClientCount} />
            <SummaryCard detail="Active organization accounts" icon={Wrench} title="Maintenance staff" tone="green" value={dashboard.data.activeStaffCount} />
          </div>
        : null}
      <div className="cmp-dashboard-grid cmp-workspace-dashboard-grid">
        <Card>
          <CardHeader>
            <div><CardTitle>Recent complaints</CardTitle><CardDescription>Latest requests received by the organization.</CardDescription></div>
            <Link className="cmp-back-link" to="/complaints">View all <ChevronRight size={14} /></Link>
          </CardHeader>
          <CardContent className="flush">
            {recent.isPending
              ? <div className="cmp-workspace-skeleton-list"><span /><span /><span /></div>
              : recent.data?.complaints.length
                ? <div className="cmp-workspace-table-wrap">
                    <table className="cmp-table cmp-feature-table">
                      <thead><tr><th>COMPLAINT</th><th>RESIDENT</th><th>STATUS</th><th>PRIORITY</th></tr></thead>
                      <tbody>
                        {recent.data.complaints.map((complaint) => (
                          <tr key={complaint.id}>
                            <td><Link className="cmp-feature-complaint-link" to={`/complaints/${complaint.id}`}><strong>{complaint.title}</strong><span>{complaint.reference}</span></Link></td>
                            <td>{complaint.clientProperty.clientProfile.user.displayName}</td>
                            <td><StatusBadge status={complaint.status} /></td>
                            <td><StatusBadge status={complaint.priority} /></td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                : <EmptyState description="New organization requests will appear here." title="No complaints yet" />}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Quick access</CardTitle><CardDescription>Common administration tasks.</CardDescription></div></CardHeader>
          <CardContent className="cmp-workspace-quick-links">
            <Link to="/task-assignments"><Wrench size={17} /> Review task assignments <ChevronRight size={15} /></Link>
            <Link to="/clients"><Users size={17} /> Browse clients <ChevronRight size={15} /></Link>
            <Link to="/violations"><Building2 size={17} /> Manage violations <ChevronRight size={15} /></Link>
            <Link to="/reports"><FileBarChart2 size={17} /> Organization reports <ChevronRight size={15} /></Link>
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export function ClientDashboardPage({ user }: { user: CmpUser }) {
  const navigate = useNavigate();
  const billing = useQuery({
    queryKey: ["client-dashboard-billing"],
    queryFn: () => apiGet<{ data: {
      totalInvoices: number;
      pendingPayments: number;
      paidInvoices: number;
      outstandingAmount: string;
      currency: string;
    } }>("/client/billing-summary").then((result) => result.data),
    staleTime: 30_000
  });
  const complaints = useQuery({
    queryKey: ["client-dashboard-complaints"],
    queryFn: () => apiGet<{ data: ComplaintListResult }>("/client/complaints?page=1&pageSize=5")
      .then((result) => result.data),
    staleTime: 30_000
  });
  const violations = useQuery({
    queryKey: ["client-dashboard-violations"],
    queryFn: () => apiGet<{ data: { violations: Array<{ id: string; title: string; status: string; createdAt: string }>; pagination: Pagination } }>("/client/violations?page=1&pageSize=5")
      .then((result) => result.data),
    staleTime: 30_000
  });

  return (
    <>
      <PageHeading
        action={<Button onClick={() => navigate("/complaints/new")}><ClipboardList size={15} /> Submit a complaint</Button>}
        description="Track requests and notices for your properties."
        eyebrow="YOUR COMMUNITY"
        title={`Welcome, ${user.displayName.split(" ")[0]}`}
      />
      {complaints.isPending || violations.isPending || billing.isPending ? <LoadingCards count={2} /> : null}
      <ErrorNotice error={complaints.error ?? violations.error ?? billing.error} />
      <div className="cmp-stat-grid cmp-workspace-client-stats">
        <SummaryCard detail="All requests in your history" icon={ClipboardList} title="My complaints" value={complaints.data?.pagination.total ?? "—"} />
        <SummaryCard detail="Notices associated with your properties" icon={Bell} title="Violation notices" tone="amber" value={violations.data?.pagination.total ?? "—"} />
        <SummaryCard detail="Approved and issued invoices" icon={FileText} title="My invoices" value={billing.data?.totalInvoices ?? "—"} />
        <SummaryCard
          detail="Issued balances awaiting payment"
          icon={ArrowDownRight}
          title="Outstanding"
          tone="teal"
          value={billing.data
            ? new Intl.NumberFormat(undefined, { style: "currency", currency: billing.data.currency }).format(Number(billing.data.outstandingAmount))
            : "—"}
        />
      </div>
      <Link className="cmp-back-link" to="/my-invoices">View bills and invoices <ChevronRight size={14} /></Link>
      <div className="cmp-dashboard-grid cmp-workspace-dashboard-grid">
        <Card>
          <CardHeader>
            <div><CardTitle>Recent complaints</CardTitle><CardDescription>See the latest status of your requests.</CardDescription></div>
            <Link className="cmp-back-link" to="/complaints">View all <ChevronRight size={14} /></Link>
          </CardHeader>
          <CardContent className="cmp-workspace-activity-list">
            {complaints.data?.complaints.map((complaint) => (
              <Link className="cmp-workspace-activity" key={complaint.id} to={`/complaints/${complaint.id}`}>
                <span className="cmp-workspace-activity-icon"><ClipboardList size={16} /></span>
                <span className="cmp-workspace-activity-copy">
                  <strong>{complaint.title}</strong>
                  <small>{complaint.reference} · {complaint.clientProperty.property.name}</small>
                </span>
                <StatusBadge status={complaint.status} />
              </Link>
            ))}
            {!complaints.isPending && complaints.data?.complaints.length === 0
              ? <EmptyState
                action={<Button onClick={() => navigate("/complaints/new")} size="sm">Submit your first complaint</Button>}
                  description="Create a request to begin tracking its progress."
                  title="No complaints yet"
                />
              : null}
          </CardContent>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Property notices</CardTitle><CardDescription>Recent notices that may need your attention.</CardDescription></div><Link className="cmp-back-link" to="/violations">View notices <ChevronRight size={14} /></Link></CardHeader>
          <CardContent className="cmp-workspace-activity-list">
            {(violations.data?.violations ?? []).slice(0, 4).map((violation) => (
              <Link className="cmp-workspace-activity" key={violation.id} to={`/violations/${violation.id}`}>
                <span className="cmp-workspace-activity-icon amber"><Bell size={16} /></span>
                <span className="cmp-workspace-activity-copy"><strong>{violation.title}</strong><small>{dateTime(violation.createdAt)}</small></span>
                <StatusBadge status={violation.status} />
              </Link>
            ))}
            {!violations.isPending && violations.data?.violations.length === 0
              ? <EmptyState description="There are no notices associated with your properties." title="All clear" />
              : null}
          </CardContent>
        </Card>
      </div>
    </>
  );
}

export function StaffDashboardPage() {
  const tasks = useQuery({
    queryKey: ["staff-dashboard-tasks"],
    queryFn: () => apiGet<{ data: {
      tasks: Array<{
        id: string;
        status: string;
        priority: string;
        dueAt: string | null;
        assignedAt: string;
        complaint: { id: string; title: string; status: string; clientProperty: { property: { name: string; city: string } } };
      }>;
      pagination: Pagination;
    } }>("/staff/tasks?pageSize=100").then((result) => result.data),
    staleTime: 30_000
  });
  const active = tasks.data?.tasks ?? [];
  const inProgress = active.filter((task) => task.status === "IN_PROGRESS");
  const urgent = active.filter((task) => task.priority === "URGENT" || task.priority === "HIGH");

  return (
    <>
      <PageHeading
        description="Your current assignments, deadlines, and completed maintenance work."
        eyebrow="MAINTENANCE WORKSPACE"
        title="Dashboard"
      />
      {tasks.isPending ? <LoadingCards count={3} /> : null}
      <ErrorNotice error={tasks.error} />
      <div className="cmp-stat-grid cmp-workspace-client-stats">
        <SummaryCard detail="Currently assigned and active" icon={Wrench} title="Active tasks" tone="teal" value={tasks.data?.pagination.total ?? "—"} />
        <SummaryCard detail="Work currently underway" icon={ArrowUpRight} title="In progress" tone="amber" value={inProgress.length} />
        <SummaryCard detail="High or urgent priority" icon={CheckCircle2} title="Priority attention" tone="green" value={urgent.length} />
      </div>
      <Card className="cmp-workspace-task-overview">
        <CardHeader>
          <div><CardTitle>Next up</CardTitle><CardDescription>Open a task to review location and instructions.</CardDescription></div>
          <Link className="cmp-back-link" to="/tasks">All assigned tasks <ChevronRight size={14} /></Link>
        </CardHeader>
        <CardContent className="cmp-workspace-activity-list">
          {active.slice(0, 5).map((task) => (
            <Link className="cmp-workspace-activity" key={task.id} to={`/tasks/${task.complaint.id}`}>
              <span className="cmp-workspace-activity-icon teal"><Wrench size={16} /></span>
              <span className="cmp-workspace-activity-copy">
                <strong>{task.complaint.title}</strong>
                <small>{task.complaint.clientProperty.property.name}, {task.complaint.clientProperty.property.city}{task.dueAt ? ` · Due ${dateTime(task.dueAt)}` : ""}</small>
              </span>
              <StatusBadge status={task.status} />
            </Link>
          ))}
          {!tasks.isPending && active.length === 0
            ? <EmptyState description="New assignments will be shown here." title="No active tasks" />
            : null}
        </CardContent>
      </Card>
    </>
  );
}

function useDebouncedValue(value: string, delayMs = 300): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}

export function ClientDirectoryPage() {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search.trim());
  const params = new URLSearchParams({ page: String(page), pageSize: "25" });
  if (debouncedSearch) params.set("search", debouncedSearch);
  const query = useQuery({
    queryKey: ["admin-clients", debouncedSearch, page],
    queryFn: () => apiGet<{ data: { clients: ClientRow[]; pagination: Pagination } }>(`/admin/clients?${params}`)
      .then((result) => result.data)
  });

  return (
    <>
      <PageHeading description="Search client accounts and the properties associated with each profile." eyebrow="PEOPLE MANAGEMENT" title="Clients" />
      <Card className="cmp-filter-card">
        <CardContent className="cmp-feature-filters cmp-workspace-filters">
          <label className="cmp-filter-search">
            <span>Search clients</span>
            <input aria-label="Search clients by name, email, or client number" className="cmp-form-control" onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Name, email, or client number" value={search} />
          </label>
        </CardContent>
      </Card>
      <ErrorNotice error={query.error} />
      <Card>
        <CardHeader><div><CardTitle>Client directory</CardTitle><CardDescription>{query.data ? `${query.data.pagination.total} client accounts` : "Organization clients"}</CardDescription></div></CardHeader>
        <CardContent className="flush">
          {query.isPending
            ? <div className="cmp-workspace-skeleton-list"><span /><span /><span /></div>
            : <div className="cmp-workspace-table-wrap">
                <table className="cmp-table cmp-feature-table">
                  <thead><tr><th>CLIENT</th><th>CLIENT NUMBER</th><th>PROPERTIES</th><th>ACCOUNT</th><th>JOINED</th></tr></thead>
                  <tbody>
                    {(query.data?.clients ?? []).map((client) => (
                      <tr key={client.id}>
                        <td><span className="cmp-workspace-person"><Avatar initials={client.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("")} /><span><strong>{client.displayName}</strong><small>{client.email}</small></span></span></td>
                        <td>{client.clientProfile.clientNumber}</td>
                        <td><span className="cmp-workspace-property-list">{client.clientProfile.clientProperties.map(({ property, isPrimary }) => <span key={property.id}>{property.name}{isPrimary ? " · Primary" : ""}</span>)}</span>{client.clientProfile.clientProperties.length === 0 ? "No properties linked" : null}</td>
                        <td><StatusBadge status={client.status} /></td>
                        <td>{dateTime(client.createdAt)}</td>
                      </tr>
                    ))}
                    {!query.error && !query.data?.clients.length
                      ? <tr><td className="cmp-empty-cell" colSpan={5}>No clients match this search.</td></tr>
                      : null}
                  </tbody>
                </table>
              </div>}
          <div className="cmp-feature-pagination">
            <span>{query.data ? `Page ${query.data.pagination.page} of ${query.data.pagination.totalPages || 1} · ${query.data.pagination.total} clients` : " "}</span>
            <div>
              <Button aria-label="Previous page" disabled={page <= 1 || query.isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))} size="sm" variant="outline"><ChevronLeft size={14} /> Previous</Button>
              <Button aria-label="Next page" disabled={!query.data?.pagination.totalPages || page >= query.data.pagination.totalPages || query.isFetching} onClick={() => setPage((current) => current + 1)} size="sm" variant="outline">Next <ChevronRight size={14} /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

export function TaskAssignmentsPage() {
  const [status, setStatus] = useState("ASSIGNED");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const debouncedSearch = useDebouncedValue(search.trim());
  const params = new URLSearchParams({ page: String(page), pageSize: "25" });
  if (status) params.set("status", status);
  if (debouncedSearch) params.set("search", debouncedSearch);
  const query = useQuery({
    queryKey: ["admin-task-assignments", status, debouncedSearch, page],
    queryFn: () => apiGet<{ data: ComplaintListResult }>(`/admin/complaints?${params}`).then((result) => result.data)
  });
  const assignments = query.data?.complaints.filter((complaint) => complaint.assignments?.length) ?? [];

  return (
    <>
      <PageHeading description="Review current assignment ownership and open a complaint to assign or reassign work." eyebrow="WORK MANAGEMENT" title="Task assignments" />
      <Card className="cmp-filter-card">
        <CardContent className="cmp-feature-filters cmp-workspace-filters">
          <label className="cmp-filter-search"><span>Search assignments</span><input aria-label="Search assignments" className="cmp-form-control" onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Reference, complaint, client, property" value={search} /></label>
          <label>Status<select className="cmp-form-control" onChange={(event) => { setStatus(event.target.value); setPage(1); }} value={status}><option value="ASSIGNED">Assigned</option><option value="IN_PROGRESS">In progress</option></select></label>
        </CardContent>
      </Card>
      <ErrorNotice error={query.error} />
      <Card>
        <CardHeader><div><CardTitle>Organization assignments</CardTitle><CardDescription>{query.data ? `${query.data.pagination.total} complaint records` : "Assignment activity"}</CardDescription></div></CardHeader>
        <CardContent className="flush">
          {query.isPending
            ? <div className="cmp-workspace-skeleton-list"><span /><span /><span /></div>
            : <div className="cmp-workspace-table-wrap">
                <table className="cmp-table cmp-feature-table">
                  <thead><tr><th>COMPLAINT</th><th>RESIDENT</th><th>ASSIGNEE</th><th>PRIORITY</th><th>STATUS</th><th>DUE</th></tr></thead>
                  <tbody>
                    {assignments.map((complaint) => {
                      const assignment = complaint.assignments?.[0];
                      return <tr key={complaint.id}>
                        <td><Link className="cmp-feature-complaint-link" to={`/complaints/${complaint.id}`}><strong>{complaint.title}</strong><span>{complaint.reference} · {complaint.clientProperty.property.name}</span></Link></td>
                        <td>{complaint.clientProperty.clientProfile.user.displayName}</td>
                        <td>{assignment?.employeeProfile.user.displayName ?? "Not assigned"}</td>
                        <td><StatusBadge status={complaint.priority} /></td>
                        <td><StatusBadge status={complaint.status} /></td>
                        <td>{assignment?.dueAt ? dateTime(assignment.dueAt) : "No deadline"}</td>
                      </tr>;
                    })}
                    {!query.error && !assignments.length
                      ? <tr><td className="cmp-empty-cell" colSpan={6}>No task assignments match these filters.</td></tr>
                      : null}
                  </tbody>
                </table>
              </div>}
          <div className="cmp-feature-pagination">
            <span>{query.data ? `Page ${query.data.pagination.page} of ${query.data.pagination.totalPages || 1}` : " "}</span>
            <div>
              <Button aria-label="Previous page" disabled={page <= 1 || query.isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))} size="sm" variant="outline"><ChevronLeft size={14} /> Previous</Button>
              <Button aria-label="Next page" disabled={!query.data?.pagination.totalPages || page >= query.data.pagination.totalPages || query.isFetching} onClick={() => setPage((current) => current + 1)} size="sm" variant="outline">Next <ChevronRight size={14} /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

export function ReportsPage() {
  const query = useQuery({
    queryKey: ["admin-dashboard"],
    queryFn: () => apiGet<{ data: DashboardResult }>("/admin/dashboard").then((result) => result.data),
    staleTime: 30_000
  });
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");
  const reportParams = new URLSearchParams();
  if (startDate) reportParams.set("startDate", startDate);
  if (endDate) reportParams.set("endDate", endDate);
  const violationReport = useQuery({
    queryKey: ["violation-report", startDate, endDate],
    queryFn: () => apiGet<{ data: ViolationReport }>(
      `/admin/violation-reports${reportParams.size ? `?${reportParams}` : ""}`
    ).then((result) => result.data)
  });
  const totalComplaints = query.data?.complaintCount ?? 0;

  function exportViolationReport() {
    const report = violationReport.data;
    if (!report) return;
    const rows: string[][] = [
      ["CMP Violation Report"],
      ["Period", report.period.startDate ?? "All time", report.period.endDate ?? "All time"],
      ["Metric", "Value"],
      ["Violations", String(report.totals.violations)],
      ["Overdue violations", String(report.totals.overdue)],
      ["Warnings", String(report.totals.warnings)],
      ["Active appeals", String(report.totals.activeAppeals)],
      ["Fine proposals", String(report.totals.finesProposed)],
      ["Approved fines", String(report.totals.finesApproved)],
      ["Approved fine amount", `${report.currency} ${report.totals.fineAmount}`],
      ["Collected fine amount", `${report.currency} ${report.totals.collectedAmount}`],
      ["Outstanding fine amount", `${report.currency} ${report.totals.outstandingFineAmount}`],
      [],
      ["Category", "Count"],
      ...report.categoryCounts.map((row) => [row.name, String(row.count)]),
      [],
      ["Status", "Count"],
      ...report.statusCounts.map((row) => [row.name, String(row.count)]),
      [],
      ["Property", "Count"],
      ...report.propertyCounts.map((row) => [row.name, String(row.count)])
    ];
    const csv = rows.map((row) =>
      row.map((value) => `"${String(value ?? "").replaceAll("\"", "\"\"")}"`).join(",")
    ).join("\r\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `cmp-violation-report-${startDate || "all"}-${endDate || "time"}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
  return (
    <>
      <PageHeading description="Live organization-level counts from the maintenance and violation records." eyebrow="ANALYTICS" title="Reports" />
      {query.isPending ? <LoadingCards /> : null}
      <ErrorNotice error={query.error} />
      {query.data
        ? <>
            <div className="cmp-stat-grid">
              <SummaryCard detail="All recorded requests" icon={ClipboardList} title="Complaints" value={query.data.complaintCount} />
              <SummaryCard detail="Still open" icon={ArrowDownRight} title="Open complaints" tone="amber" value={query.data.openComplaintCount} />
              <SummaryCard detail="Active clients" icon={Users} title="Clients" tone="teal" value={query.data.activeClientCount} />
              <SummaryCard detail="Active staff" icon={Wrench} title="Maintenance staff" tone="green" value={query.data.activeStaffCount} />
            </div>
            <div className="cmp-dashboard-grid cmp-workspace-dashboard-grid">
              <Card>
                <CardHeader><div><CardTitle>Complaint status</CardTitle><CardDescription>Distribution across all current organization complaints.</CardDescription></div></CardHeader>
                <CardContent className="cmp-workspace-bars">
                  {query.data.complaintStatusCounts.length
                    ? query.data.complaintStatusCounts.map(({ status, count }) => (
                        <div className="cmp-workspace-bar-row" key={status}>
                          <span>{label(status)}</span>
                          <span className="cmp-workspace-bar-track"><span style={{ width: `${totalComplaints ? Math.max(2, count / totalComplaints * 100) : 0}%` }} /></span>
                          <strong>{count}</strong>
                        </div>
                      ))
                    : <EmptyState description="Status totals will appear after requests are submitted." title="No complaint data" />}
                </CardContent>
              </Card>
              <Card>
                <CardHeader><div><CardTitle>Violation status</CardTitle><CardDescription>Current premises notice lifecycle totals.</CardDescription></div></CardHeader>
                <CardContent className="cmp-workspace-bars">
                  {query.data.violationStatusCounts.length
                    ? query.data.violationStatusCounts.map(({ status, count }) => (
                        <div className="cmp-workspace-bar-row" key={status}>
                          <span>{label(status)}</span>
                          <span className="cmp-workspace-bar-track"><span className="is-teal" style={{ width: `${Math.max(2, count / Math.max(1, query.data.violationStatusCounts.reduce((sum, item) => sum + item.count, 0)) * 100)}%` }} /></span>
                          <strong>{count}</strong>
                        </div>
                      ))
                    : <EmptyState description="No violation notices have been recorded." title="No violation data" />}
                </CardContent>
              </Card>
            </div>
            <Card>
              <CardHeader>
                <div><CardTitle>Violation reporting</CardTitle><CardDescription>Organization-wide violation, warning, appeal, fine, and collection totals.</CardDescription></div>
                <Button disabled={!violationReport.data} onClick={exportViolationReport} size="sm" variant="outline">Export CSV</Button>
              </CardHeader>
              <CardContent>
                <div className="cmp-feature-filters cmp-management-filters">
                  <label>
                    Start date
                    <input className="cmp-form-control" onChange={(event) => setStartDate(event.target.value)} type="date" value={startDate} />
                  </label>
                  <label>
                    End date
                    <input className="cmp-form-control" onChange={(event) => setEndDate(event.target.value)} type="date" value={endDate} />
                  </label>
                </div>
                {violationReport.isPending
                  ? <LoadingCards count={4} />
                  : violationReport.error
                    ? <ErrorNotice error={violationReport.error} />
                    : violationReport.data
                      ? <>
                          <div className="cmp-stat-grid">
                            <SummaryCard detail="In the selected period" icon={ShieldAlert} title="Violations" value={violationReport.data.totals.violations} />
                            <SummaryCard detail="Deadline overdue" icon={ArrowDownRight} title="Overdue" tone="amber" value={violationReport.data.totals.overdue} />
                            <SummaryCard detail="Formal warnings issued" icon={AlertTriangle} title="Warnings" tone="teal" value={violationReport.data.totals.warnings} />
                            <SummaryCard detail="Submitted or under review" icon={ClipboardList} title="Active appeals" tone="green" value={violationReport.data.totals.activeAppeals} />
                          </div>
                          <div className="cmp-billing-summary-grid">
                            <div><span>Fine proposals</span><strong>{violationReport.data.totals.finesProposed}</strong></div>
                            <div><span>Approved fines</span><strong>{violationReport.data.totals.finesApproved}</strong></div>
                            <div><span>Collected</span><strong>{violationReport.data.currency} {violationReport.data.totals.collectedAmount}</strong></div>
                            <div><span>Outstanding fines</span><strong>{violationReport.data.currency} {violationReport.data.totals.outstandingFineAmount}</strong></div>
                          </div>
                          <div className="cmp-dashboard-grid cmp-workspace-dashboard-grid">
                            <Card>
                              <CardHeader><div><CardTitle>Category distribution</CardTitle><CardDescription>Most frequently recorded violation categories.</CardDescription></div></CardHeader>
                              <CardContent className="cmp-workspace-bars">
                                {violationReport.data.categoryCounts.map((row) => (
                                  <div className="cmp-workspace-bar-row" key={row.name}>
                                    <span>{row.name}</span>
                                    <span className="cmp-workspace-bar-track"><span className="is-teal" style={{ width: `${Math.max(2, row.count / Math.max(1, violationReport.data.totals.violations) * 100)}%` }} /></span>
                                    <strong>{row.count}</strong>
                                  </div>
                                ))}
                                {violationReport.data.categoryCounts.length === 0 ? <EmptyState description="No violations match this period." title="No category data" /> : null}
                              </CardContent>
                            </Card>
                            <Card>
                              <CardHeader><div><CardTitle>Property distribution</CardTitle><CardDescription>Properties with the highest recorded violation counts.</CardDescription></div></CardHeader>
                              <CardContent className="cmp-workspace-bars">
                                {violationReport.data.propertyCounts.map((row) => (
                                  <div className="cmp-workspace-bar-row" key={row.name}>
                                    <span>{row.name}</span>
                                    <span className="cmp-workspace-bar-track"><span style={{ width: `${Math.max(2, row.count / Math.max(1, violationReport.data.totals.violations) * 100)}%` }} /></span>
                                    <strong>{row.count}</strong>
                                  </div>
                                ))}
                                {violationReport.data.propertyCounts.length === 0 ? <EmptyState description="No properties match this period." title="No property data" /> : null}
                              </CardContent>
                            </Card>
                          </div>
                        </>
                      : null}
              </CardContent>
            </Card>
            <p className="cmp-report-source">Counts reflect current records and do not include soft-deleted items.</p>
          </>
        : null}
    </>
  );
}

export function AccountPage({ user, settings = false }: { user: CmpUser; settings?: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const navigate = useNavigate();
  const [passwordError, setPasswordError] = useState("");
  const profileMutation = useMutation({
    mutationFn: (input: { displayName: string; username: string | null; phone: string | null }) =>
      apiPatch<{ user: CmpUser }>("/auth/me/profile", input),
    onSuccess: async ({ user: updatedUser }) => {
      queryClient.setQueryData(["auth", "me"], updatedUser);
      toast({ tone: "success", title: "Profile updated", detail: "Your account information has been saved." });
    }
  });
  const emailMutation = useMutation({
    mutationFn: (input: { email: string; currentPassword: string }) =>
      apiPost<{ message: string }>("/auth/me/email", input),
    onSuccess: () => {
      toast({
        tone: "success",
        title: "Verification email sent",
        detail: "Your current email remains active until you verify the new address."
      });
    }
  });
  const passwordMutation = useMutation({
    mutationFn: (input: { currentPassword: string; newPassword: string }) =>
      apiPost<void>("/auth/me/password", input),
    onSuccess: () => {
      toast({ tone: "success", title: "Password changed", detail: "Sign in again with your new password." });
      queryClient.setQueryData(["auth", "me"], null);
      navigate("/login", { replace: true });
    }
  });
  const roleNames: Record<CmpRole, string> = {
    ADMIN: "Organization administrator",
    CLIENT: "Community client",
    MANAGER: "Community manager",
    WORKER: "Worker",
    FIELD_WORKER: "Field worker"
  };
  return (
    <>
      <PageHeading
        description={settings
          ? "Manage your administrator account and employee access."
          : "View the account information used to sign in to your community workspace."}
        eyebrow={settings ? "ADMIN SETTINGS" : "ACCOUNT"}
        title={settings ? "Account settings" : "Profile"}
      />
      <div className="cmp-account-layout">
        <Card>
          <CardHeader><div><CardTitle>Account information</CardTitle><CardDescription>{settings ? "Update your administrator profile." : "These details are supplied by your authenticated account."}</CardDescription></div></CardHeader>
          <CardContent className="cmp-account-profile">
            <Avatar initials={user.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("")} />
            <div><strong>{user.displayName}</strong><span>{user.email}</span></div>
          </CardContent>
          <CardContent className="cmp-side-facts cmp-account-facts">
            <div><span>Role</span><strong>{roleNames[user.role]}</strong></div>
            <div><span>Account status</span><strong>{user.status === "ACTIVE" ? "Active" : user.status.replaceAll("_", " ").toLowerCase()}</strong></div>
            {user.isOriginalSuperAdmin ? <div><span>Account type</span><strong>Original Super Admin</strong></div> : null}
            <div><span>Organization ID</span><strong className="cmp-account-id">{user.organizationId}</strong></div>
            <div><span>Account ID</span><strong className="cmp-account-id">{user.id}</strong></div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><div><CardTitle>Account security</CardTitle><CardDescription>Sessions use secure, HttpOnly cookies.</CardDescription></div></CardHeader>
          <CardContent className="cmp-workspace-security-note">
            <CheckCircle2 aria-hidden="true" size={18} />
            <p>{settings
              ? "Password changes require your current password. Email changes take effect only after verifying the new address."
              : "Contact your organization administrator to update account details."}</p>
          </CardContent>
        </Card>
      </div>
      {settings
        ? <>
            <Card className="cmp-management-form-card">
              <CardHeader><div><CardTitle>Profile details</CardTitle><CardDescription>Username is optional; when set, it can be used instead of your email to sign in.</CardDescription></div></CardHeader>
              <CardContent>
                <ErrorNotice error={profileMutation.error} />
                <form
                  className="cmp-feature-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    profileMutation.mutate({
                      displayName: String(form.get("displayName") ?? "").trim(),
                      username: String(form.get("username") ?? "").trim() || null,
                      phone: String(form.get("phone") ?? "").trim() || null
                    });
                  }}
                >
                  <div className="cmp-form-grid">
                    <label>Full name<input className="cmp-form-control" defaultValue={user.displayName} maxLength={160} name="displayName" required /></label>
                    <label>Username<input autoComplete="username" className="cmp-form-control" defaultValue={user.username ?? ""} maxLength={80} name="username" /></label>
                    <label>Phone number<input autoComplete="tel" className="cmp-form-control" defaultValue={user.phone ?? ""} maxLength={32} name="phone" type="tel" /></label>
                  </div>
                  <div className="cmp-form-actions">
                    <Button disabled={profileMutation.isPending} type="submit">{profileMutation.isPending ? "Saving..." : "Save profile"}</Button>
                  </div>
                </form>
              </CardContent>
            </Card>
            <Card className="cmp-management-form-card">
              <CardHeader><div><CardTitle>Change email address</CardTitle><CardDescription>We will send a one-time verification link to the new address.</CardDescription></div></CardHeader>
              <CardContent>
                <ErrorNotice error={emailMutation.error} />
                <form
                  className="cmp-feature-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    emailMutation.mutate({
                      email: String(form.get("email") ?? "").trim(),
                      currentPassword: String(form.get("currentPassword") ?? "")
                    });
                  }}
                >
                  <div className="cmp-form-grid">
                    <label>New email address<input autoComplete="email" className="cmp-form-control" defaultValue={user.email} maxLength={320} name="email" required type="email" /></label>
                    <label>Current password<input autoComplete="current-password" className="cmp-form-control" name="currentPassword" required type="password" /></label>
                  </div>
                  <div className="cmp-form-actions"><Button disabled={emailMutation.isPending} type="submit">{emailMutation.isPending ? "Sending..." : "Send verification link"}</Button></div>
                </form>
              </CardContent>
            </Card>
            <Card className="cmp-management-form-card">
              <CardHeader><div><CardTitle>Change password</CardTitle><CardDescription>Changing your password revokes active sessions, including this one.</CardDescription></div></CardHeader>
              <CardContent>
                {passwordError ? <div className="cmp-feature-error" role="alert">{passwordError}</div> : null}
                <ErrorNotice error={passwordMutation.error} />
                <form
                  className="cmp-feature-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    const form = new FormData(event.currentTarget);
                    const currentPassword = String(form.get("currentPassword") ?? "");
                    const newPassword = String(form.get("newPassword") ?? "");
                    const confirmPassword = String(form.get("confirmPassword") ?? "");
                    if (newPassword !== confirmPassword) {
                      setPasswordError("New passwords do not match.");
                      return;
                    }
                    setPasswordError("");
                    passwordMutation.mutate({ currentPassword, newPassword });
                  }}
                >
                  <div className="cmp-form-grid">
                    <label>Current password<input autoComplete="current-password" className="cmp-form-control" name="currentPassword" required type="password" /></label>
                    <label>New password<input autoComplete="new-password" className="cmp-form-control" minLength={12} name="newPassword" required type="password" /></label>
                    <label>Confirm new password<input autoComplete="new-password" className="cmp-form-control" minLength={12} name="confirmPassword" required type="password" /></label>
                  </div>
                  <div className="cmp-form-actions"><Button disabled={passwordMutation.isPending} type="submit">{passwordMutation.isPending ? "Updating..." : "Change password"}</Button></div>
                </form>
              </CardContent>
            </Card>
            <Card className="cmp-management-form-card">
              <CardHeader><div><CardTitle>Employee access management</CardTitle><CardDescription>Invite employees, manage access, and update authorized employee roles.</CardDescription></div></CardHeader>
              <CardContent><Link className="cmp-inline-link" to="/employees">Open employee management</Link></CardContent>
            </Card>
          </>
        : null}
    </>
  );
}

export function NotificationsPage({ audience }: { audience: "CLIENT" | "TEAM" }) {
  const path = audience === "CLIENT" ? "/client/notifications" : "/staff/notifications";
  const query = useQuery({
    queryKey: [audience === "CLIENT" ? "client-notifications" : "staff-notifications"],
    queryFn: () => apiGet<{ data: NotificationRow[] }>(path).then((result) => result.data),
    staleTime: 30_000
  });
  return (
    <>
      <PageHeading description={audience === "CLIENT" ? "Complaint and violation updates for your properties." : "New work assignments for your task queue."} eyebrow="ACTIVITY" title="Notifications" />
      <ErrorNotice error={query.error} />
      <Card>
        <CardContent className="cmp-workspace-notifications">
          {query.isPending
            ? <div className="cmp-workspace-skeleton-list"><span /><span /><span /></div>
            : query.data?.map((notification) => {
                const href = notification.resourceId
                  ? notification.resourceType === "VIOLATION"
                    ? `/violations/${notification.resourceId}`
                    : audience === "CLIENT"
                      ? `/complaints/${notification.resourceId}`
                      : `/tasks/${notification.resourceId}`
                  : undefined;
                return (
                  <article className={`cmp-notification-item${notification.readAt ? "" : " is-unread"}`} key={notification.id}>
                    <span className="cmp-notification-icon"><Bell size={16} /></span>
                    <div><strong>{notification.title}</strong><p>{notification.body}</p><time dateTime={notification.createdAt}>{dateTime(notification.createdAt)}</time></div>
                    {href ? <Link aria-label={`View ${notification.title}`} to={href}><ChevronRight size={16} /></Link> : null}
                  </article>
                );
              })}
          {!query.isPending && query.data?.length === 0
            ? <EmptyState description="There are no new notifications for this account." title="You are all caught up" />
            : null}
        </CardContent>
      </Card>
    </>
  );
}
