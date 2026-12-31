import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ArrowLeft,
  Bell,
  Check,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  FileImage,
  FileText,
  Plus,
  Search,
  ShieldCheck,
  Wrench
} from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { Avatar } from "../../components/ui/avatar.js";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { dateTime, ErrorNotice, PageHeading } from "../../components/feature-page.js";
import { useToast } from "../../components/ui/toast.js";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle
} from "../../components/ui/card.js";
import type { CmpRole, CmpUser } from "../../services/cmp-api.js";
import { MaintenanceEvidencePanel } from "./maintenance-evidence-panel.js";
import {
  apiGet,
  apiPatch,
  apiPost,
  apiUpload,
  canManageOrganization,
  isTaskWorker
} from "../../services/cmp-api.js";

type ComplaintStatus =
  | "SUBMITTED"
  | "UNDER_REVIEW"
  | "ASSIGNED"
  | "IN_PROGRESS"
  | "RESOLVED"
  | "VERIFIED"
  | "CLOSED"
  | "REOPENED"
  | "REJECTED";
type ComplaintPriority = "LOW" | "NORMAL" | "HIGH" | "URGENT";

interface ComplaintListItem {
  id: string;
  reference: string;
  title: string;
  status: ComplaintStatus;
  priority: ComplaintPriority;
  createdAt: string;
  category: { id: string; name: string };
  clientProperty: {
    property: { id: string; code: string; name: string };
    clientProfile: { user: { id: string; displayName: string; email?: string } };
  };
}

interface ComplaintHistoryItem {
  id: string;
  eventType: string;
  assignmentId: string | null;
  fromStatus: ComplaintStatus | null;
  toStatus: ComplaintStatus;
  note: string | null;
  createdAt: string;
  actor: { displayName: string };
}

interface ComplaintAttachment {
  id: string;
  taskAssignmentId: string | null;
  originalName: string;
  contentType: string;
  kind: "SUBMISSION" | "RESOLUTION" | "BEFORE_MAINTENANCE" | "AFTER_MAINTENANCE" | "COMPLAINT_EVIDENCE" | "ADDITIONAL_EVIDENCE";
  sizeBytes: number;
  createdAt: string;
}

interface ComplaintAssignment {
  id: string;
  status: "ASSIGNED" | "ACCEPTED" | "IN_PROGRESS" | "COMPLETED" | "CANCELLED";
  priority?: ComplaintPriority;
  instructions?: string | null;
  dueAt?: string | null;
  assignedAt: string;
  endedAt: string | null;
  employeeProfile: {
    id: string;
    jobTitle: string | null;
    department?: string | null;
    user: { id: string; displayName: string; email?: string; phone?: string | null };
  };
}

interface ComplaintDetail extends ComplaintListItem {
  description: string;
  submittedAt: string;
  resolvedAt: string | null;
  closedAt: string | null;
  category: { id: string; name: string; description?: string | null };
  clientProperty: {
    property: {
      id: string;
      code: string;
      name: string;
      addressLine1: string;
      addressLine2: string | null;
      city: string;
      region: string | null;
      postalCode: string | null;
    };
    clientProfile: { user: { id: string; displayName: string; email?: string; phone?: string | null } };
  };
  assignments: ComplaintAssignment[];
  evidencePolicy?: MaintenanceEvidencePolicy;
  attachments: ComplaintAttachment[];
  history: ComplaintHistoryItem[];
  remarks?: Array<{
    id: string;
    body: string;
    createdAt: string;
    author: { displayName: string };
  }>;
}

interface ComplaintListResponse {
  complaints: ComplaintListItem[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

interface Category {
  id: string;
  name: string;
  description: string | null;
}

interface PropertyAssociation {
  isPrimary: boolean;
  property: { id: string; code: string; name: string; addressLine1: string; city: string };
}

interface MaintenanceStaff {
  id: string;
  jobTitle: string | null;
  department: string | null;
  user: { displayName: string; email: string };
}

interface NotificationItem {
  id: string;
  title: string;
  body: string;
  resourceType: string | null;
  resourceId: string | null;
  readAt: string | null;
  createdAt: string;
}

interface MaintenanceEvidencePolicy {
  requireBeforeMaintenancePhoto: boolean;
  requireAfterMaintenancePhoto: boolean;
}

function MaintenanceEvidencePolicyCard() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const policyQuery = useQuery({
    queryKey: ["maintenance-evidence-policy"],
    queryFn: () => apiGet<{ data: MaintenanceEvidencePolicy }>("/admin/maintenance-evidence-policy")
      .then((result) => result.data)
  });
  const policyMutation = useMutation({
    mutationFn: (policy: MaintenanceEvidencePolicy) =>
      apiPatch<{ data: MaintenanceEvidencePolicy }>("/admin/maintenance-evidence-policy", policy),
    onSuccess: async () => {
      toast({ tone: "success", title: "Evidence requirements saved" });
      await queryClient.invalidateQueries({ queryKey: ["maintenance-evidence-policy"] });
    }
  });

  function savePolicy(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    policyMutation.mutate({
      requireBeforeMaintenancePhoto: form.get("requireBeforeMaintenancePhoto") === "on",
      requireAfterMaintenancePhoto: form.get("requireAfterMaintenancePhoto") === "on"
    });
  }

  return (
    <Card>
      <CardHeader>
        <div>
          <CardTitle>Maintenance evidence requirements</CardTitle>
          <CardDescription>Workers must upload every required photo category before resolving a task.</CardDescription>
        </div>
      </CardHeader>
      <CardContent>
        <ErrorNotice error={policyQuery.error ?? policyMutation.error} />
        {policyQuery.data
          ? <form className="cmp-feature-form cmp-evidence-policy-form" key={JSON.stringify(policyQuery.data)} onSubmit={savePolicy}>
              <label className="cmp-billing-checkbox">
                <input defaultChecked={policyQuery.data.requireBeforeMaintenancePhoto} name="requireBeforeMaintenancePhoto" type="checkbox" />
                Require before-maintenance photos
              </label>
              <label className="cmp-billing-checkbox">
                <input defaultChecked={policyQuery.data.requireAfterMaintenancePhoto} name="requireAfterMaintenancePhoto" type="checkbox" />
                Require after-maintenance photos
              </label>
              <Button disabled={policyMutation.isPending} type="submit">
                {policyMutation.isPending ? "Saving..." : "Save requirements"}
              </Button>
            </form>
          : <p className="cmp-empty-note">{policyQuery.isPending ? "Loading evidence requirements..." : "Evidence requirements are unavailable."}</p>}
      </CardContent>
    </Card>
  );
}

function displayStatus(status: ComplaintStatus): string {
  return status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function taskEventLabel(eventType: string): string {
  const labels: Record<string, string> = {
    ASSIGNED: "Task assigned",
    REASSIGNED: "Task reassigned",
    ACKNOWLEDGED: "Assignment acknowledged",
    WORK_NOTE: "Work remark",
    WORK_STARTED: "Work started",
    RESOLVED: "Work marked resolved"
  };
  return labels[eventType] ?? "Task updated";
}

function localDateTimeInput(value: Date): string {
  const localTime = new Date(value.getTime() - value.getTimezoneOffset() * 60_000);
  return localTime.toISOString().slice(0, 16);
}

function StatusBadge({ status }: { status: ComplaintStatus }) {
  const variant = status === "RESOLVED" || status === "VERIFIED" || status === "CLOSED"
    ? "success"
    : status === "REJECTED"
      ? "danger"
      : status === "IN_PROGRESS" || status === "ASSIGNED"
        ? "primary"
        : status === "UNDER_REVIEW" || status === "REOPENED"
          ? "warning"
          : "default";
  return <Badge variant={variant}>{displayStatus(status)}</Badge>;
}

function PriorityBadge({ priority }: { priority: ComplaintPriority }) {
  const variant = priority === "URGENT" || priority === "HIGH"
    ? "danger"
    : priority === "LOW"
      ? "info"
      : "outline";
  return <Badge variant={variant}>{priority.toLowerCase()}</Badge>;
}

function roleHome(_role: CmpRole): string {
  return "/dashboard";
}

function listQueryUrl(
  filters: {
    search: string;
    status: string;
    priority: string;
    categoryId: string;
    from: string;
    to: string;
    page: number;
  }
): string {
  const params = new URLSearchParams();
  if (filters.search.trim()) params.set("search", filters.search.trim());
  if (filters.status) params.set("status", filters.status);
  if (filters.priority) params.set("priority", filters.priority);
  if (filters.categoryId) params.set("categoryId", filters.categoryId);
  if (filters.from) params.set("from", filters.from);
  if (filters.to) params.set("to", filters.to);
  params.set("page", String(filters.page));
  params.set("pageSize", "25");
  return params.toString();
}

export function ComplaintListPage({ user }: { user: CmpUser }) {
  const navigate = useNavigate();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [priority, setPriority] = useState("");
  const [categoryId, setCategoryId] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [page, setPage] = useState(1);
  const canManage = canManageOrganization(user.role);
  const basePath = canManage ? "/admin" : "/client";
  const categoryQuery = useQuery({
    queryKey: ["complaint-categories", user.role],
    queryFn: () => apiGet<{ data: Category[] }>(`${basePath}/complaint-categories`).then((result) => result.data)
  });
  const filters = { search, status, priority, categoryId, from, to, page };
  const query = useQuery({
    queryKey: ["complaints", user.role, filters],
    queryFn: () => apiGet<{ data: ComplaintListResponse }>(
      `${basePath}/complaints?${listQueryUrl(filters)}`
    ).then((result) => result.data)
  });
  const complaints = query.data?.complaints ?? [];
  const totalPages = query.data?.pagination.totalPages ?? 0;
  const clearFilters = () => {
    setSearch("");
    setStatus("");
    setPriority("");
    setCategoryId("");
    setFrom("");
    setTo("");
    setPage(1);
  };

  return (
    <>
      <PageHeading
        action={user.role === "CLIENT"
          ? <Button onClick={() => navigate("/complaints/new")}><Plus size={15} /> New complaint</Button>
          : undefined}
        description={canManage
          ? "Search, assign, and track maintenance work across your organization."
          : "Follow the progress of maintenance requests for your properties."}
        eyebrow={canManage ? "WORK MANAGEMENT" : "YOUR COMMUNITY"}
        title={canManage ? "Complaint management" : "My complaints"}
      />
      {user.role === "ADMIN" ? <MaintenanceEvidencePolicyCard /> : null}
      <Card className="cmp-filter-card">
        <CardContent className="cmp-feature-filters">
          <label className="cmp-filter-search">
            <span>Search complaints</span>
            <span className="cmp-input-with-icon">
              <Search aria-hidden="true" size={15} />
              <input
                className="cmp-form-control"
                onChange={(event) => { setSearch(event.target.value); setPage(1); }}
                placeholder="Reference, title, resident, property..."
                value={search}
              />
            </span>
          </label>
          <label>
            Status
            <select className="cmp-form-control" onChange={(event) => { setStatus(event.target.value); setPage(1); }} value={status}>
              <option value="">All statuses</option>
              {complaintStatuses.map((item) => <option key={item} value={item}>{displayStatus(item)}</option>)}
            </select>
          </label>
          <label>
            Priority
            <select className="cmp-form-control" onChange={(event) => { setPriority(event.target.value); setPage(1); }} value={priority}>
              <option value="">All priorities</option>
              {["LOW", "NORMAL", "HIGH", "URGENT"].map((item) => <option key={item} value={item}>{item}</option>)}
            </select>
          </label>
          <label>
            Category
            <select className="cmp-form-control" onChange={(event) => { setCategoryId(event.target.value); setPage(1); }} value={categoryId}>
              <option value="">All categories</option>
              {(categoryQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <label>
            From
            <input className="cmp-form-control" onChange={(event) => { setFrom(event.target.value); setPage(1); }} type="date" value={from} />
          </label>
          <label>
            To
            <input className="cmp-form-control" onChange={(event) => { setTo(event.target.value); setPage(1); }} type="date" value={to} />
          </label>
          <Button className="cmp-filter-reset" onClick={clearFilters} size="sm" variant="ghost">Clear</Button>
        </CardContent>
      </Card>
      <ErrorNotice error={query.error ?? categoryQuery.error} />
      <Card className="cmp-complaint-table-card">
        <CardHeader>
          <div>
            <CardTitle>{canManage ? "All complaints" : "Request history"}</CardTitle>
            <CardDescription>
              {query.data ? `${query.data.pagination.total} total requests` : "Loading complaint records..."}
            </CardDescription>
          </div>
          {query.isFetching ? <span className="cmp-muted-text">Updating…</span> : null}
        </CardHeader>
        <CardContent className="flush">
          <div className="cmp-table-wrap">
            <table className="cmp-table cmp-feature-table">
              <thead>
                <tr>
                  <th scope="col">COMPLAINT</th>
                  {canManage ? <th scope="col">RESIDENT</th> : null}
                  <th scope="col">PROPERTY</th>
                  <th scope="col">CATEGORY</th>
                  <th scope="col">PRIORITY</th>
                  <th scope="col">STATUS</th>
                  <th scope="col">SUBMITTED</th>
                </tr>
              </thead>
              <tbody>
                {complaints.map((complaint) => (
                  <tr key={complaint.id}>
                    <td>
                      <Link className="cmp-feature-complaint-link" to={`/complaints/${complaint.id}`}>
                        <strong>{complaint.title}</strong>
                        <span>{complaint.reference}</span>
                      </Link>
                    </td>
                    {canManage
                      ? <td>{complaint.clientProperty.clientProfile.user.displayName}</td>
                      : null}
                    <td>{complaint.clientProperty.property.name}<small>{complaint.clientProperty.property.code}</small></td>
                    <td>{complaint.category.name}</td>
                    <td><PriorityBadge priority={complaint.priority} /></td>
                    <td><StatusBadge status={complaint.status} /></td>
                    <td>{dateTime(complaint.createdAt)}</td>
                  </tr>
                ))}
                {!query.isPending && complaints.length === 0
                  ? <tr><td className="cmp-empty-cell" colSpan={canManage ? 7 : 6}>No complaints match these filters.</td></tr>
                  : null}
              </tbody>
            </table>
          </div>
          <div className="cmp-feature-pagination">
            <span>Page {query.data?.pagination.page ?? 1} of {totalPages || 1}</span>
            <div>
              <Button
                aria-label="Previous page"
                disabled={page <= 1 || query.isFetching}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
                size="sm"
                variant="outline"
              >
                <ChevronLeft size={14} /> Previous
              </Button>
              <Button
                aria-label="Next page"
                disabled={!totalPages || page >= totalPages || query.isFetching}
                onClick={() => setPage((current) => current + 1)}
                size="sm"
                variant="outline"
              >
                Next <ChevronRight size={14} />
              </Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

const complaintStatuses: ComplaintStatus[] = [
  "SUBMITTED", "UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "RESOLVED",
  "VERIFIED", "CLOSED", "REOPENED", "REJECTED"
];

export function NewComplaintPage() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const propertyQuery = useQuery({
    queryKey: ["client-properties"],
    queryFn: () => apiGet<{ data: PropertyAssociation[] }>("/client/properties").then((result) => result.data)
  });
  const categoryQuery = useQuery({
    queryKey: ["complaint-categories", "CLIENT"],
    queryFn: () => apiGet<{ data: Category[] }>("/client/complaint-categories").then((result) => result.data)
  });
  const submitComplaint = useMutation({
    mutationFn: (formData: FormData) =>
      apiUpload<{ data: { id: string } }>("/client/complaints", formData).then((result) => result.data),
    onSuccess: async (complaint) => {
      toast({ tone: "success", title: "Complaint submitted", detail: "You can track its status from your complaint history." });
      await queryClient.invalidateQueries({ queryKey: ["complaints", "CLIENT"] });
      navigate(`/complaints/${complaint.id}`);
    }
  });

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    for (const file of selectedFiles) form.append("images", file);
    submitComplaint.mutate(form);
  }

  function changeFiles(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    setSelectedFiles(files.slice(0, 5));
  }

  return (
    <>
      <PageHeading
        description="Tell us what needs attention. Your request will be routed to the right team."
        eyebrow="MAINTENANCE REQUEST"
        title="Submit a complaint"
      />
      <Card className="cmp-form-card">
        <CardHeader>
          <div>
            <CardTitle>Request details</CardTitle>
            <CardDescription>Required fields are marked in the form.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <ErrorNotice error={propertyQuery.error ?? categoryQuery.error ?? submitComplaint.error} />
          <form className="cmp-feature-form" onSubmit={submit}>
            <div className="cmp-form-grid">
              <label>
                Property
                <select className="cmp-form-control" name="propertyId" required>
                  <option value="">Choose a property</option>
                  {(propertyQuery.data ?? []).map(({ property }) => (
                    <option key={property.id} value={property.id}>{property.name} · {property.code}</option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select className="cmp-form-control" name="categoryId" required>
                  <option value="">Choose a category</option>
                  {(categoryQuery.data ?? []).map((category) => (
                    <option key={category.id} value={category.id}>{category.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Priority
                <select className="cmp-form-control" defaultValue="NORMAL" name="priority">
                  <option value="LOW">Low</option>
                  <option value="NORMAL">Normal</option>
                  <option value="HIGH">High</option>
                </select>
                <small>Urgent priority is set by an administrator when needed.</small>
              </label>
              <label className="cmp-form-wide">
                Complaint title
                <input className="cmp-form-control" maxLength={180} minLength={5} name="title" placeholder="Briefly describe the issue" required />
              </label>
              <label className="cmp-form-wide">
                Description
                <textarea className="cmp-form-control cmp-form-textarea" maxLength={10000} minLength={10} name="description" placeholder="Include relevant details and when the issue started." required rows={5} />
              </label>
              <label className="cmp-form-wide">
                Photos <span className="cmp-optional-label">Optional · up to 5 images, 5 MB each</span>
                <span className="cmp-file-picker">
                  <FileImage aria-hidden="true" size={18} />
                  <input accept="image/jpeg,image/png,image/webp" multiple onChange={changeFiles} type="file" />
                  <span>{selectedFiles.length ? `${selectedFiles.length} image${selectedFiles.length === 1 ? "" : "s"} selected` : "Choose JPEG, PNG, or WebP images"}</span>
                </span>
              </label>
            </div>
            <div className="cmp-form-actions">
              <Link className="cmp-back-link" to="/complaints"><ArrowLeft size={14} /> Cancel</Link>
              <Button disabled={submitComplaint.isPending || propertyQuery.isPending || categoryQuery.isPending} type="submit">
                {submitComplaint.isPending ? "Submitting..." : "Submit complaint"}
              </Button>
            </div>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

export function ComplaintDetailPage({ user }: { user: CmpUser }) {
  const { complaintId = "" } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [remark, setRemark] = useState("");
  const [workNote, setWorkNote] = useState("");
  const [workRemark, setWorkRemark] = useState("");
  const [selectedEmployeeId, setSelectedEmployeeId] = useState("");
  const [assignmentPriority, setAssignmentPriority] = useState<ComplaintPriority | "">("");
  const [assignmentInstructions, setAssignmentInstructions] = useState("");
  const [assignmentDueAt, setAssignmentDueAt] = useState("");
  const canManage = canManageOrganization(user.role);
  const taskWorker = isTaskWorker(user.role);
  const basePath = canManage ? "/admin" : user.role === "CLIENT" ? "/client" : "/staff/tasks";
  const query = useQuery({
    queryKey: ["complaint", user.role, complaintId],
    queryFn: () => apiGet<{ data: ComplaintDetail }>(`${basePath}/${taskWorker ? "" : "complaints/"}${complaintId}`)
      .then((result) => result.data),
    enabled: Boolean(complaintId)
  });
  const staffQuery = useQuery({
    queryKey: ["maintenance-staff"],
    queryFn: () => apiGet<{ data: MaintenanceStaff[] }>("/admin/maintenance-staff").then((result) => result.data),
    enabled: canManage
  });
  const complaint = query.data;
  const assignment = complaint?.assignments.find((item) => item.status !== "CANCELLED");
  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["complaint", user.role, complaintId] }),
      queryClient.invalidateQueries({ queryKey: ["complaints"] }),
      queryClient.invalidateQueries({ queryKey: ["staff-tasks"] }),
      queryClient.invalidateQueries({ queryKey: ["client-notifications"] })
    ]);
  };
  const statusMutation = useMutation({
    mutationFn: (nextStatus: string) =>
      apiPatch(`/admin/complaints/${complaintId}/status`, { status: nextStatus }),
    onSuccess: async () => { toast({ tone: "success", title: "Complaint status updated" }); await invalidate(); }
  });
  const workRemarkMutation = useMutation({
    mutationFn: (note: string) => apiPost(`/staff/tasks/${assignment?.id}/remarks`, { note }),
    onSuccess: async () => {
      setWorkRemark("");
      toast({ tone: "success", title: "Work remark added" });
      await invalidate();
    }
  });
  const verifyMutation = useMutation({
    mutationFn: () => apiPost(`/admin/complaints/${complaintId}/verify`, {}),
    onSuccess: async () => { toast({ tone: "success", title: "Resolution verified" }); await invalidate(); }
  });
  const priorityMutation = useMutation({
    mutationFn: (nextPriority: string) =>
      apiPatch(`/admin/complaints/${complaintId}/priority`, { priority: nextPriority }),
    onSuccess: async () => { toast({ tone: "success", title: "Priority updated" }); await invalidate(); }
  });
  const assignMutation = useMutation({
    mutationFn: (input: {
      employeeProfileId: string;
      priority: ComplaintPriority;
      instructions: string;
      dueAt?: string;
    }) => apiPost(`/admin/complaints/${complaintId}/assign`, input),
    onSuccess: async () => {
      setSelectedEmployeeId("");
      setAssignmentInstructions("");
      setAssignmentDueAt("");
      toast({ tone: "success", title: "Task assignment saved" });
      await invalidate();
    }
  });
  const remarkMutation = useMutation({
    mutationFn: (body: string) => apiPost(`/admin/complaints/${complaintId}/remarks`, { body }),
    onSuccess: async () => {
      setRemark("");
      toast({ tone: "success", title: "Internal remark added" });
      await invalidate();
    }
  });
  const taskMutation = useMutation({
    mutationFn: (body: { status: "ACCEPTED" | "IN_PROGRESS" | "COMPLETED"; note?: string }) =>
      apiPatch(`/staff/tasks/${assignment?.id}/status`, body),
    onSuccess: async () => { toast({ tone: "success", title: "Task status updated" }); await invalidate(); }
  });

  if (query.isPending) return <div className="cmp-feature-loading">Loading complaint details…</div>;
  if (query.error || !complaint) {
    return (
      <>
        <Link className="cmp-back-link" to={roleHome(user.role)}><ArrowLeft size={14} /> Back</Link>
        <ErrorNotice error={query.error ?? new Error("The complaint could not be found.")} />
      </>
    );
  }

  const canAssign = canManage &&
    ["UNDER_REVIEW", "ASSIGNED", "IN_PROGRESS", "REOPENED"].includes(complaint.status);
  const statusOptions = complaint.status === "SUBMITTED"
    ? ["UNDER_REVIEW", "REJECTED"]
    : complaint.status === "UNDER_REVIEW"
      ? ["REJECTED"]
      : complaint.status === "RESOLVED" || complaint.status === "VERIFIED" || complaint.status === "CLOSED"
        ? ["REOPENED"]
        : complaint.status === "REOPENED"
          ? ["REJECTED"]
          : [];
  const assignmentEvidence = new Set(
    complaint.attachments
      .filter((attachment) => attachment.taskAssignmentId === assignment?.id)
      .map((attachment) => attachment.kind)
  );
  const requiredPhotoKinds: Array<"BEFORE_MAINTENANCE" | "AFTER_MAINTENANCE"> = [];
  if (complaint.evidencePolicy?.requireBeforeMaintenancePhoto ?? true) {
    requiredPhotoKinds.push("BEFORE_MAINTENANCE");
  }
  if (complaint.evidencePolicy?.requireAfterMaintenancePhoto ?? true) {
    requiredPhotoKinds.push("AFTER_MAINTENANCE");
  }
  const missingPhotoKinds = requiredPhotoKinds.filter((kind) => !assignmentEvidence.has(kind));
  const evidenceReady = missingPhotoKinds.length === 0;

  function submitRemark(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    remarkMutation.mutate(remark);
  }

  const mutationErrors = [
    statusMutation.error,
    verifyMutation.error,
    priorityMutation.error,
    assignMutation.error,
    remarkMutation.error,
    taskMutation.error,
    workRemarkMutation.error,
  ].filter(Boolean);

  return (
    <>
      <div className="cmp-detail-back-row">
        <Link className="cmp-back-link" to={roleHome(user.role)}><ArrowLeft size={14} /> Back to {taskWorker ? "tasks" : "complaints"}</Link>
        <span className="cmp-detail-reference">{complaint.reference}</span>
      </div>
      <div className="cmp-page-heading cmp-detail-heading">
        <div>
          <p className="cmp-eyebrow">COMPLAINT DETAILS</p>
          <h1>{complaint.title}</h1>
          <p>{complaint.clientProperty.property.name} · {complaint.clientProperty.property.code} · {complaint.category.name}</p>
        </div>
        <div className="cmp-detail-heading-badges">
          <StatusBadge status={complaint.status} />
          <PriorityBadge priority={complaint.priority} />
        </div>
      </div>
      {assignment?.status === "COMPLETED" &&
      ["VERIFIED", "CLOSED"].includes(complaint.status) &&
      (canManage || taskWorker)
        ? <div className="cmp-detail-back-row">
            <Link
              className="cmp-back-link"
              to={`${user.role === "ADMIN" ? "/billing" : "/maintenance-bills"}?complaintId=${complaint.id}&taskAssignmentId=${assignment.id}`}
            >
              <FileText size={15} /> Add bill for this complaint
            </Link>
          </div>
        : null}
      {mutationErrors.map((error, index) => <ErrorNotice error={error} key={index} />)}
      <div className="cmp-detail-grid">
        <div className="cmp-detail-main-column">
          <Card>
            <CardHeader>
              <div><CardTitle>Request overview</CardTitle><CardDescription>Submitted {dateTime(complaint.submittedAt)}</CardDescription></div>
            </CardHeader>
            <CardContent className="cmp-detail-content">
              <p className="cmp-detail-description">{complaint.description}</p>
              <div className="cmp-detail-facts">
                <div><span>Property</span><strong>{complaint.clientProperty.property.name}</strong></div>
                <div><span>Address</span><strong>{complaint.clientProperty.property.addressLine1}, {complaint.clientProperty.property.city}</strong></div>
                <div><span>Category</span><strong>{complaint.category.name}</strong></div>
                <div><span>Priority</span><strong><PriorityBadge priority={complaint.priority} /></strong></div>
                {user.role !== "CLIENT"
                  ? <div><span>Resident</span><strong>{complaint.clientProperty.clientProfile.user.displayName}</strong></div>
                  : null}
              </div>
            </CardContent>
          </Card>

          <MaintenanceEvidencePanel
            assignedAt={assignment?.assignedAt ?? null}
            attachments={complaint.attachments}
            categoryName={complaint.category.name}
            clientName={complaint.clientProperty.clientProfile.user.displayName}
            complaintId={complaint.id}
            complaintStatus={complaint.status}
            description={complaint.description}
            evidencePolicy={complaint.evidencePolicy ?? null}
            isWorker={taskWorker}
            propertyCode={complaint.clientProperty.property.code}
            propertyName={complaint.clientProperty.property.name}
            reference={complaint.reference}
            taskId={assignment?.id ?? null}
            taskStatus={assignment?.status ?? null}
            title={complaint.title}
          />

          <Card>
            <CardHeader><div><CardTitle>Status history</CardTitle><CardDescription>Every complaint status transition is recorded.</CardDescription></div></CardHeader>
            <CardContent>
              <ol className="cmp-timeline">
                {complaint.history.map((item) => (
                  <li className="cmp-timeline-item" key={item.id}>
                    <span className="cmp-timeline-marker"><Check size={12} /></span>
                    <div className="cmp-timeline-copy">
                      <strong>{item.eventType === "STATUS_CHANGED" ? displayStatus(item.toStatus) : taskEventLabel(item.eventType)}</strong>
                      <p>{item.note || `Updated by ${item.actor.displayName}`}</p>
                      <time dateTime={item.createdAt}>{dateTime(item.createdAt)}</time>
                    </div>
                  </li>
                ))}
              </ol>
            </CardContent>
          </Card>

          {canManage && complaint.remarks
            ? <Card>
                <CardHeader><div><CardTitle>Internal remarks</CardTitle><CardDescription>Visible to administrators only.</CardDescription></div></CardHeader>
                <CardContent>
                  {complaint.remarks.length
                    ? <div className="cmp-remarks-list">
                        {complaint.remarks.map((item) => (
                          <article className="cmp-remark" key={item.id}>
                            <p>{item.body}</p>
                            <span>{item.author.displayName} · {dateTime(item.createdAt)}</span>
                          </article>
                        ))}
                      </div>
                    : <p className="cmp-empty-note">No internal remarks yet.</p>}
                  <form className="cmp-inline-remark" onSubmit={submitRemark}>
                    <textarea
                      className="cmp-form-control cmp-form-textarea"
                      maxLength={4000}
                      minLength={2}
                      onChange={(event) => setRemark(event.target.value)}
                      placeholder="Add an internal note for the team"
                      required
                      rows={3}
                      value={remark}
                    />
                    <Button disabled={remarkMutation.isPending} size="sm" type="submit">
                      {remarkMutation.isPending ? "Saving..." : "Add internal remark"}
                    </Button>
                  </form>
                </CardContent>
              </Card>
            : null}
        </div>

        <aside className="cmp-detail-side-column">
          {canManage
            ? <Card>
                <CardHeader><div><CardTitle>Manage complaint</CardTitle><CardDescription>Actions follow the complaint workflow.</CardDescription></div></CardHeader>
                <CardContent className="cmp-action-stack">
                  <label>
                    Priority
                    <select
                      className="cmp-form-control"
                      disabled={priorityMutation.isPending}
                      onChange={(event) => priorityMutation.mutate(event.target.value)}
                      value={complaint.priority}
                    >
                      {["LOW", "NORMAL", "HIGH", "URGENT"].map((item) => <option key={item} value={item}>{item}</option>)}
                    </select>
                  </label>
                  {canAssign
                    ? <>
                        <label>
                        {assignment ? "Reassign to maintenance staff" : "Assign to maintenance staff"}
                        <select
                          className="cmp-form-control"
                          disabled={assignMutation.isPending || staffQuery.isPending}
                          onChange={(event) => setSelectedEmployeeId(event.target.value)}
                          value={selectedEmployeeId}
                        >
                          <option value="">{assignment ? `Currently: ${assignment.employeeProfile.user.displayName}` : "Choose an employee"}</option>
                          {(staffQuery.data ?? [])
                            .filter((employee) => employee.id !== assignment?.employeeProfile.id)
                            .map((employee) => (
                            <option key={employee.id} value={employee.id}>
                              {employee.user.displayName}{employee.jobTitle ? ` · ${employee.jobTitle}` : ""}{employee.department ? ` · ${employee.department}` : ""}
                            </option>
                          ))}
                        </select>
                      </label>
                        <label>
                          Task priority
                          <select
                            className="cmp-form-control"
                            onChange={(event) => setAssignmentPriority(event.target.value as ComplaintPriority)}
                            value={assignmentPriority || assignment?.priority || complaint.priority}
                          >
                            {["LOW", "NORMAL", "HIGH", "URGENT"].map((item) => <option key={item} value={item}>{item}</option>)}
                          </select>
                        </label>
                        <label>
                          Assignment instructions
                          <textarea
                            className="cmp-form-control cmp-form-textarea"
                            maxLength={2000}
                            onChange={(event) => setAssignmentInstructions(event.target.value)}
                            placeholder="Add guidance for the assigned technician"
                            rows={3}
                            value={assignmentInstructions}
                          />
                        </label>
                        <label>
                          Deadline
                          <input
                            className="cmp-form-control"
                            min={localDateTimeInput(new Date(Date.now() + 60_000))}
                            onChange={(event) => setAssignmentDueAt(event.target.value)}
                            type="datetime-local"
                            value={assignmentDueAt}
                          />
                        </label>
                        <Button
                          disabled={!selectedEmployeeId || assignMutation.isPending}
                          onClick={() => assignMutation.mutate({
                            employeeProfileId: selectedEmployeeId,
                            priority: assignmentPriority || assignment?.priority || complaint.priority,
                            instructions: assignmentInstructions,
                            ...(assignmentDueAt ? { dueAt: new Date(assignmentDueAt).toISOString() } : {})
                          })}
                          type="button"
                        >
                          {assignMutation.isPending ? "Saving assignment..." : assignment ? "Reassign task" : "Assign task"}
                        </Button>
                      </>
                    : null}
                  {statusOptions.map((nextStatus) => (
                    <Button
                      key={nextStatus}
                      disabled={statusMutation.isPending}
                      onClick={() => {
                        const destructive = nextStatus === "REJECTED" || nextStatus === "CLOSED" || nextStatus === "REOPENED";
                        if (!destructive || window.confirm(`${nextStatus === "REOPENED" ? "Reopen" : nextStatus === "REJECTED" ? "Reject" : "Close"} this complaint?`)) {
                          statusMutation.mutate(nextStatus);
                        }
                      }}
                      variant={nextStatus === "REJECTED" ? "outline" : "secondary"}
                    >
                      {nextStatus === "REOPENED" ? "Reopen complaint" : nextStatus === "UNDER_REVIEW" ? "Start review" : nextStatus === "REJECTED" ? "Reject complaint" : "Close complaint"}
                    </Button>
                  ))}
                  {complaint.status === "RESOLVED"
                    ? <Button disabled={verifyMutation.isPending} onClick={() => {
                        if (window.confirm("Verify that the reported work is complete?")) verifyMutation.mutate();
                      }}>
                        <ShieldCheck size={15} /> {verifyMutation.isPending ? "Verifying..." : "Verify resolution"}
                      </Button>
                    : null}
                </CardContent>
              </Card>
            : null}

          {user.role === "CLIENT"
            ? <Card>
                <CardHeader><div><CardTitle>Assigned technician</CardTitle><CardDescription>Current maintenance assignment</CardDescription></div></CardHeader>
                <CardContent>
                  {assignment
                    ? <div className="cmp-assignee">
                        <Avatar initials={assignment.employeeProfile.user.displayName.split(/\s+/).map((part) => part[0]).slice(0, 2).join("")} tone="teal" />
                        <div><strong>{assignment.employeeProfile.user.displayName}</strong><span>{assignment.employeeProfile.jobTitle || "Maintenance staff"}</span></div>
                      </div>
                    : <p className="cmp-empty-note">A technician will appear here after your complaint is assigned.</p>}
                </CardContent>
              </Card>
            : null}

          {taskWorker
            ? <Card>
                <CardHeader><div><CardTitle>Task actions</CardTitle><CardDescription>Update your assigned work and record the resolution.</CardDescription></div></CardHeader>
                <CardContent className="cmp-action-stack">
                  <div className="cmp-assignee">
                    <Wrench aria-hidden="true" size={17} />
                    <div><strong>{assignment?.status.replaceAll("_", " ") ?? "Assigned task"}</strong><span>Assigned {assignment ? dateTime(assignment.assignedAt) : ""}</span></div>
                  </div>
                  {assignment?.instructions
                    ? <p className="cmp-task-instructions"><strong>Instructions</strong>{assignment.instructions}</p>
                    : null}
                  {assignment?.dueAt
                    ? <p className="cmp-task-deadline"><strong>Deadline</strong>{dateTime(assignment.dueAt)}</p>
                    : null}
                  {assignment && assignment.status === "ASSIGNED"
                    ? <Button disabled={taskMutation.isPending} onClick={() => taskMutation.mutate({ status: "ACCEPTED" })} variant="outline">Accept task</Button>
                    : null}
                  {assignment && ["ASSIGNED", "ACCEPTED"].includes(assignment.status) && complaint.status === "ASSIGNED"
                    ? <Button disabled={taskMutation.isPending} onClick={() => taskMutation.mutate({ status: "IN_PROGRESS" })}>
                        {taskMutation.isPending ? "Updating..." : "Start work"}
                      </Button>
                    : null}
                  {assignment && assignment.status === "IN_PROGRESS" && complaint.status === "IN_PROGRESS"
                    ? <>
                      <form className="cmp-feature-form" onSubmit={(event) => {
                        event.preventDefault();
                        workRemarkMutation.mutate(workRemark.trim());
                      }}>
                        <label>
                          Work remark
                          <textarea
                            className="cmp-form-control cmp-form-textarea"
                            maxLength={2000}
                            minLength={2}
                            onChange={(event) => setWorkRemark(event.target.value)}
                            placeholder="Record progress or findings for the task history."
                            required
                            rows={3}
                            value={workRemark}
                          />
                        </label>
                        <Button disabled={workRemarkMutation.isPending || workRemark.trim().length < 2} size="sm" type="submit">
                          {workRemarkMutation.isPending ? "Saving..." : "Add work remark"}
                        </Button>
                      </form>
                      <form className="cmp-feature-form" onSubmit={(event) => {
                        event.preventDefault();
                        if (window.confirm("Mark this task as resolved using the work summary provided?")) {
                          taskMutation.mutate({ status: "COMPLETED", note: workNote.trim() });
                        }
                      }}>
                        <label>
                          Work summary
                          <textarea
                            className="cmp-form-control cmp-form-textarea"
                            minLength={10}
                            onChange={(event) => setWorkNote(event.target.value)}
                            placeholder="Describe the work completed and outcome."
                            required
                            rows={4}
                            value={workNote}
                          />
                        </label>
                        {!evidenceReady
                          ? <p className="cmp-evidence-policy-note" role="status">
                              Upload the required {missingPhotoKinds.map((kind) => kind === "BEFORE_MAINTENANCE" ? "before" : "after").join(" and ")} photos before resolving this task.
                            </p>
                          : null}
                        <Button disabled={taskMutation.isPending || workNote.trim().length < 10 || !evidenceReady} type="submit">
                          {taskMutation.isPending ? "Saving..." : "Mark resolved"}
                        </Button>
                        </form>
                    </>
                    : null}
                  {assignment?.status === "COMPLETED"
                    ? <Badge variant="success">Work completed · awaiting admin verification</Badge>
                    : null}
                </CardContent>
              </Card>
            : null}

          <Card>
            <CardHeader><div><CardTitle>Request details</CardTitle><CardDescription>Reference and timing</CardDescription></div></CardHeader>
            <CardContent className="cmp-side-facts">
              <div><span>Reference</span><strong>{complaint.reference}</strong></div>
              <div><span>Submitted</span><strong>{dateTime(complaint.submittedAt)}</strong></div>
              {complaint.resolvedAt ? <div><span>Resolved</span><strong>{dateTime(complaint.resolvedAt)}</strong></div> : null}
              {complaint.closedAt ? <div><span>Closed</span><strong>{dateTime(complaint.closedAt)}</strong></div> : null}
            </CardContent>
          </Card>
        </aside>
      </div>
    </>
  );
}

export function StaffTaskListPage({ view = "assigned" }: { view?: "assigned" | "in-progress" | "completed" }) {
  const [search, setSearch] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [priority, setPriority] = useState("");
  const [page, setPage] = useState(1);
  const includeCompleted = view === "completed";
  useEffect(() => {
    const timer = window.setTimeout(() => setDebouncedSearch(search.trim()), 300);
    return () => window.clearTimeout(timer);
  }, [search]);
  const params = new URLSearchParams({
    includeCompleted: String(includeCompleted),
    page: String(page),
    pageSize: "25"
  });
  if (view === "in-progress") params.set("status", "IN_PROGRESS");
  if (view === "completed") params.set("status", "COMPLETED");
  if (debouncedSearch) params.set("search", debouncedSearch);
  if (priority) params.set("priority", priority);
  const query = useQuery({
    queryKey: ["staff-tasks", view, debouncedSearch, priority, page],
    queryFn: () => apiGet<{ data: {
      tasks: Array<{
        id: string;
        status: string;
        priority: ComplaintPriority;
        instructions: string | null;
        dueAt: string | null;
        endedAt: string | null;
        assignedAt: string;
        complaint: {
          id: string;
          title: string;
          status: ComplaintStatus;
          priority: ComplaintPriority;
          clientProperty: { property: { name: string; addressLine1: string; city: string } };
        };
      }>;
      pagination: { page: number; pageSize: number; total: number; totalPages: number };
    } }>(`/staff/tasks?${params}`).then((result) => result.data)
  });
  const visibleTasks = query.data?.tasks ?? [];
  const pageTitle = view === "completed"
    ? "Completed tasks"
    : view === "in-progress"
      ? "In progress"
      : "Assigned tasks";
  return (
    <>
      <PageHeading
        description={view === "completed"
          ? "Review completed work and its final status."
          : view === "in-progress"
            ? "Focus on tasks currently being worked on."
            : "Review assigned work, update progress, and document completed repairs."}
        eyebrow="MAINTENANCE WORKSPACE"
        title={pageTitle}
      />
      <Card className="cmp-filter-card">
        <CardContent className="cmp-feature-filters cmp-workspace-filters">
          <label className="cmp-filter-search">
            <span>Search tasks</span>
            <span className="cmp-input-with-icon"><Search aria-hidden="true" size={15} /><input className="cmp-form-control" onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Task or property" value={search} /></span>
          </label>
          <label>Priority<select className="cmp-form-control" onChange={(event) => { setPriority(event.target.value); setPage(1); }} value={priority}><option value="">All priorities</option>{["LOW", "NORMAL", "HIGH", "URGENT"].map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
        </CardContent>
      </Card>
      {query.isPending
        ? <div aria-label="Loading assigned tasks" className="cmp-task-grid" role="status">{[1, 2, 3].map((item) => <Card className="cmp-task-card cmp-skeleton-card" key={item}><span className="cmp-skeleton cmp-skeleton-value" /><span className="cmp-skeleton cmp-skeleton-caption" /></Card>)}</div>
        : null}
      <ErrorNotice error={query.error} />
      <div className="cmp-task-grid">
        {visibleTasks.map((task) => (
          <Card className="cmp-task-card" key={task.id}>
            <div className="cmp-task-card-top">
              <PriorityBadge priority={task.priority} />
              <StatusBadge status={task.complaint.status} />
            </div>
            <h2>{task.complaint.title}</h2>
            <p>{task.complaint.clientProperty.property.name} · {task.complaint.clientProperty.property.addressLine1}, {task.complaint.clientProperty.property.city}</p>
            <span className="cmp-muted-text">Assigned {dateTime(task.assignedAt)}</span>
            {task.dueAt ? <span className="cmp-muted-text">Due {dateTime(task.dueAt)}</span> : null}
            {task.instructions ? <p className="cmp-task-instructions">{task.instructions}</p> : null}
            <Link className="cmp-task-open" to={`/tasks/${task.complaint.id}`}>Open task <ChevronRight size={14} /></Link>
          </Card>
        ))}
        {!query.isPending && !query.error && visibleTasks.length === 0
          ? <Card className="cmp-task-empty"><ClipboardList size={23} /><strong>No matching tasks</strong><span>{search || priority ? "Try changing the search or priority filter." : "New work assigned to you will appear here."}</span></Card>
          : null}
      </div>
      <div className="cmp-feature-pagination">
        <span>{query.data ? `${query.data.pagination.total} tasks · page ${query.data.pagination.page} of ${query.data.pagination.totalPages || 1}` : " "}</span>
        <div>
          <Button aria-label="Previous page" disabled={page <= 1 || query.isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))} size="sm" variant="outline"><ChevronLeft size={14} /> Previous</Button>
          <Button aria-label="Next page" disabled={!query.data?.pagination.totalPages || page >= query.data.pagination.totalPages || query.isFetching} onClick={() => setPage((current) => current + 1)} size="sm" variant="outline">Next <ChevronRight size={14} /></Button>
        </div>
      </div>
    </>
  );
}

export function ClientNotificationsPage() {
  const query = useQuery({
    queryKey: ["client-notifications"],
    queryFn: () => apiGet<{ data: NotificationItem[] }>("/client/notifications").then((result) => result.data)
  });
  return (
    <>
      <PageHeading
        description="Status changes for your community maintenance requests."
        eyebrow="ACTIVITY"
        title="Notifications"
      />
      <ErrorNotice error={query.error} />
      <Card>
        <CardContent className="cmp-notification-list">
          {(query.data ?? []).map((notification) => (
            <article className="cmp-notification-item" key={notification.id}>
              <span className="cmp-notification-icon"><Bell size={16} /></span>
              <div>
                <strong>{notification.title}</strong>
                <p>{notification.body}</p>
                <time dateTime={notification.createdAt}>{dateTime(notification.createdAt)}</time>
              </div>
              {notification.resourceId
                ? <Link aria-label={`View ${notification.title}`} to={notification.resourceType === "VIOLATION" ? `/violations/${notification.resourceId}` : `/complaints/${notification.resourceId}`}><ChevronRight size={16} /></Link>
                : null}
            </article>
          ))}
          {!query.isPending && query.data?.length === 0
            ? <p className="cmp-empty-note">You are all caught up. Complaint updates will appear here.</p>
            : null}
        </CardContent>
      </Card>
    </>
  );
}


