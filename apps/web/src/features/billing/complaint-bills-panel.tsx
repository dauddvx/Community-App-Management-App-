import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Download, FileText, Paperclip, Send } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card.js";
import { ErrorNotice, PageHeading, dateTime } from "../../components/feature-page.js";
import { useToast } from "../../components/ui/toast.js";
import { apiDownload, apiGet, apiPatch, apiPost, apiUpload } from "../../services/cmp-api.js";

interface WorkflowPermissions {
  canCreateBills: boolean;
  canVerifyBills: boolean;
  canSendInvoices: boolean;
  canApplyDiscount: boolean;
}

interface BillService {
  id: string;
  name: string;
  description: string | null;
  category: { name: string };
  pricing: { unitPrice: string; currency: string } | null;
}

interface EligibleComplaintTask {
  id: string;
  endedAt: string | null;
  taskAssignmentId?: string;
  complaint: {
    id: string;
    reference: string;
    title: string;
    category: { name: string };
    clientProperty: {
      clientProfileId: string;
      clientProfile: { user: { displayName: string; email: string } };
      property: { id: string; code: string; name: string };
    };
  };
}

interface ComplaintBill {
  id: string;
  invoiceNumber: string;
  complaintId: string | null;
  taskAssignmentId: string | null;
  clientProfileId: string;
  status: string;
  currency: string;
  subtotal: string;
  taxAmount: string;
  additionalCharges: string;
  discount: string;
  manualDiscount: string;
  total: string;
  periodStart: string;
  periodEnd: string;
  dueAt: string;
  createdAt: string;
  complaint: { reference: string } | null;
  createdBy: { displayName: string; role: { code: string } } | null;
  taskAssignment: { id: string; endedAt: string | null } | null;
  clientProfile: { user: { displayName: string; email: string } };
  items: Array<{
    id: string;
    maintenanceServiceId: string | null;
    descriptionSnapshot: string;
    serviceCategorySnapshot: string | null;
    chargeType: string;
    propertySnapshot: string;
    quantity: number;
    unitPrice: string;
    lineTotal: string;
  }>;
  emailLogs: Array<{ attempt: number; status: string; error: string | null; attemptedAt: string }>;
  attachments: Array<{ id: string; originalName: string; contentType: string; sizeBytes: number; createdAt: string }>;
  verificationHistory: Array<{
    id: string;
    event: string;
    fromStatus: string | null;
    toStatus: string | null;
    reason: string | null;
    createdAt: string;
    actor: { displayName: string };
  }>;
}

function formatMoney(amount: string | number, currency: string): string {
  return new Intl.NumberFormat(undefined, { style: "currency", currency }).format(Number(amount));
}

function labelStatus(status: string): string {
  return status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function badgeVariant(status: string): "success" | "warning" | "danger" | "primary" | "outline" {
  if (status === "APPROVED" || status === "ISSUED" || status === "PAID") return "success";
  if (status === "PENDING_VERIFICATION" || status === "CORRECTION_REQUIRED" || status === "PARTIALLY_PAID") return "warning";
  if (status === "REJECTED" || status === "VOID") return "danger";
  if (status === "OVERDUE") return "danger";
  return "outline";
}

function currentBillingMonth(): string {
  return new Date().toISOString().slice(0, 7);
}

type BillLineDraft = {
  key: string;
  chargeType: "SERVICE" | "LABOUR" | "MATERIAL" | "ADDITIONAL";
  description: string;
  category: string;
  quantity: string;
  unitPrice: string;
  maintenanceServiceId: string;
};

function newBillLine(): BillLineDraft {
  return {
    key: crypto.randomUUID(),
    chargeType: "SERVICE",
    description: "",
    category: "",
    quantity: "1",
    unitPrice: "",
    maintenanceServiceId: ""
  };
}

export function ComplaintBillsPanel({ admin = false }: { admin?: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [searchParams] = useSearchParams();
  const [status, setStatus] = useState("");
  const [month, setMonth] = useState("");
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState("");
  const [reviewReason, setReviewReason] = useState("");
  const [selectedTaskAssignmentId, setSelectedTaskAssignmentId] = useState(
    searchParams.get("taskAssignmentId") ?? ""
  );
  const [lineItems, setLineItems] = useState<BillLineDraft[]>([newBillLine()]);
  const [discount, setDiscount] = useState("0");
  const [remarks, setRemarks] = useState("");
  const [editingInvoiceId, setEditingInvoiceId] = useState("");
  const [sendConfirmationInvoice, setSendConfirmationInvoice] = useState<ComplaintBill | null>(null);
  const [sendClientProfileId, setSendClientProfileId] = useState("");
  const requestedTaskAssignmentId = searchParams.get("taskAssignmentId") ?? "";
  const requestedComplaintId = searchParams.get("complaintId") ?? "";
  useEffect(() => {
    if (requestedTaskAssignmentId) setSelectedTaskAssignmentId(requestedTaskAssignmentId);
  }, [requestedTaskAssignmentId]);
  const permissionsQuery = useQuery({
    queryKey: ["billing-workflow-permissions"],
    queryFn: () => apiGet<{ data: WorkflowPermissions }>("/billing/permissions").then((result) => result.data)
  });
  const updateMutation = useMutation({
    mutationFn: (input: {
      invoiceId: string;
      billingMonth: string;
      items: Array<{
        chargeType: BillLineDraft["chargeType"];
        description: string;
        category: string;
        quantity: number;
        unitPrice: number;
        maintenanceServiceId?: string;
      }>;
      discount: number;
      remarks: string;
    }) => apiPatch<{ data: ComplaintBill }>(`/billing/bills/${input.invoiceId}`, {
      billingMonth: input.billingMonth,
      items: input.items,
      discount: input.discount,
      remarks: input.remarks
    }),
    onSuccess: async (result) => {
      toast({ tone: "success", title: "Draft bill updated" });
      setEditingInvoiceId("");
      setSelectedId(result.data.id);
      await refresh();
    }
  });
  const submitMutation = useMutation({
    mutationFn: (invoiceId: string) => apiPost(`/billing/bills/${invoiceId}/submit`, {}),
    onSuccess: async () => {
      toast({ tone: "success", title: "Bill submitted for verification" });
      await refresh();
    }
  });
  const canCreate = permissionsQuery.data?.canCreateBills ?? false;
  const servicesQuery = useQuery({
    queryKey: ["complaint-bill-services"],
    queryFn: () => apiGet<{ data: BillService[] }>("/billing/services").then((result) => result.data),
    enabled: canCreate
  });
  const eligibleQuery = useQuery({
    queryKey: ["eligible-complaint-billing-tasks"],
    queryFn: () => apiGet<{ data: EligibleComplaintTask[] }>("/billing/complaints").then((result) => result.data),
    enabled: canCreate
  });
  const params = new URLSearchParams();
  if (status) params.set("status", status);
  if (month) params.set("month", month);
  if (search.trim()) params.set("search", search.trim());
  const billsQuery = useQuery({
    queryKey: ["complaint-bills", status, month, search],
    queryFn: () => apiGet<{ data: ComplaintBill[] }>(`/billing/bills?${params}`).then((result) => result.data)
  });
  const selectedQuery = useQuery({
    queryKey: ["complaint-bill", selectedId],
    queryFn: () => apiGet<{ data: ComplaintBill }>(`/billing/bills/${selectedId}`).then((result) => result.data),
    enabled: Boolean(selectedId)
  });
  const refresh = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["complaint-bills"] }),
      queryClient.invalidateQueries({ queryKey: ["complaint-bill", selectedId] }),
      queryClient.invalidateQueries({ queryKey: ["eligible-complaint-billing-tasks"] })
    ]);
  };
  const createMutation = useMutation({
    mutationFn: (input: {
      complaintId: string;
      taskAssignmentId: string;
      billingMonth: string;
      items: Array<{
        chargeType: BillLineDraft["chargeType"];
        description: string;
        category: string;
        quantity: number;
        unitPrice: number;
        maintenanceServiceId?: string;
      }>;
      discount: number;
      remarks: string;
      submitForVerification: boolean;
    }) => apiPost<{ data: ComplaintBill }>("/billing/bills", input),
    onSuccess: async (result) => {
      toast({
        tone: "success",
        title: result.data.status === "PENDING_VERIFICATION" ? "Bill submitted for review" : "Complaint bill saved as draft"
      });
      setSelectedId(result.data.id);
      await refresh();
    }
  });
  const reviewMutation = useMutation({
    mutationFn: (input: { invoiceId: string; action: "APPROVE" | "REJECT" | "REQUEST_CORRECTION"; reason?: string }) =>
      apiPost(`/billing/bills/${input.invoiceId}/review`, { action: input.action, reason: input.reason }),
    onSuccess: async () => {
      toast({ tone: "success", title: "Bill review recorded" });
      setReviewReason("");
      await refresh();
    }
  });
  const sendMutation = useMutation({
    mutationFn: (input: { invoice: ComplaintBill; clientProfileId: string }) =>
      apiPost<{ data: { emailStatus: string } }>(`/billing/bills/${input.invoice.id}/send`, { clientProfileId: input.clientProfileId }),
    onSuccess: async (result) => {
      toast({
        tone: result.data.emailStatus === "FAILED" ? "error" : "success",
        title: result.data.emailStatus === "FAILED" ? "Invoice issued; email delivery failed" : "Invoice issued",
        detail: "Email delivery status is recorded in the invoice history."
      });
      setSendConfirmationInvoice(null);
      setSendClientProfileId("");
      await refresh();
    }
  });
  const resendMutation = useMutation({
    mutationFn: (invoice: ComplaintBill) =>
      apiPost<{ data: { status: string } }>(`/billing/bills/${invoice.id}/email/resend`, { confirmResend: true }),
    onSuccess: async (result) => {
      toast({
        tone: result.data.status === "FAILED" ? "error" : "success",
        title: result.data.status === "FAILED" ? "Invoice email retry failed" : "Invoice email sent"
      });
      await refresh();
    }
  });
  const uploadMutation = useMutation({
    mutationFn: (input: { invoiceId: string; files: FileList }) => {
      const body = new FormData();
      Array.from(input.files).forEach((file) => body.append("attachments", file));
      return apiUpload(`/billing/bills/${input.invoiceId}/attachments`, body);
    },
    onSuccess: async () => {
      toast({ tone: "success", title: "Supporting documents uploaded" });
      await refresh();
    }
  });

  function createBill(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const task = eligibleQuery.data?.find((candidate) => candidate.id === selectedTaskAssignmentId);
    if (!task) return;
    const items = lineItems.map((line) => ({
      chargeType: line.chargeType,
      description: line.description.trim(),
      category: line.category.trim(),
      quantity: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      ...(line.maintenanceServiceId ? { maintenanceServiceId: line.maintenanceServiceId } : {})
    }));
    if (items.some((item) => !item.description || !item.category || item.quantity < 1 || item.unitPrice <= 0 ||
      (item.chargeType === "SERVICE" && !item.maintenanceServiceId))) {
      toast({ tone: "error", title: "Complete every bill line", detail: "Each charge needs a description, category, positive quantity, and price." });
      return;
    }
    createMutation.mutate({
      complaintId: task.complaint.id,
      taskAssignmentId: task.id,
      billingMonth: String(form.get("billingMonth")),
      items,
      discount: Number(discount),
      remarks: remarks.trim(),
      submitForVerification: form.get("submitForVerification") === "on"
    });
  }

  function editBill(invoice: ComplaintBill, event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const items = lineItems.map((line) => ({
      chargeType: line.chargeType,
      description: line.description.trim(),
      category: line.category.trim(),
      quantity: Number(line.quantity),
      unitPrice: Number(line.unitPrice),
      ...(line.maintenanceServiceId ? { maintenanceServiceId: line.maintenanceServiceId } : {})
    }));
    if (items.some((item) => !item.description || !item.category || item.quantity < 1 || item.unitPrice <= 0 ||
      (item.chargeType === "SERVICE" && !item.maintenanceServiceId))) {
      toast({ tone: "error", title: "Complete every bill line", detail: "Each charge needs a description, category, positive quantity, and price." });
      return;
    }
    updateMutation.mutate({
      invoiceId: invoice.id,
      billingMonth: invoice.periodStart.slice(0, 7),
      items,
      discount: Number(discount),
      remarks: remarks.trim()
    });
  }

  function startEditing(invoice: ComplaintBill) {
    setEditingInvoiceId(invoice.id);
    setDiscount(invoice.manualDiscount ?? "0");
    setRemarks("");
    setLineItems(invoice.items.map((item) => ({
      key: item.id,
      chargeType: item.chargeType as BillLineDraft["chargeType"],
      description: item.descriptionSnapshot,
      category: item.serviceCategorySnapshot ?? "",
      quantity: String(item.quantity),
      unitPrice: item.unitPrice,
      maintenanceServiceId: item.maintenanceServiceId ?? ""
    })));
  }

  function updateLine(key: string, changes: Partial<BillLineDraft>) {
    setLineItems((lines) => lines.map((line) => line.key === key ? { ...line, ...changes } : line));
  }

  async function downloadAttachment(invoice: ComplaintBill, attachmentId: string, name: string) {
    try {
      const blob = await apiDownload(`/billing/bills/${invoice.id}/attachments/${attachmentId}`);
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = name;
      link.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      toast({
        tone: "error",
        title: "Attachment download failed",
        detail: error instanceof Error ? error.message : "Please try again."
      });
    }
  }

  const invoice = selectedQuery.data;
  const errors = [
    permissionsQuery.error,
    servicesQuery.error,
    eligibleQuery.error,
    billsQuery.error,
    selectedQuery.error,
    createMutation.error,
    updateMutation.error,
    reviewMutation.error,
    sendMutation.error,
    resendMutation.error,
    submitMutation.error,
    uploadMutation.error
  ];

  return (
    <section className="cmp-complaint-bills">
      {!admin ? <PageHeading
        description="Create bills from completed, administrator-approved billable maintenance work and follow their review and delivery status."
        eyebrow="FINANCE"
        title="Maintenance Bills"
      /> : null}
      {errors.map((error, index) => error ? <ErrorNotice error={error} key={index} /> : null)}

      {canCreate ? <Card>
        <CardHeader>
          <div>
            <CardTitle><FileText size={17} /> Create complaint bill</CardTitle>
            <CardDescription>Only assigned, completed work already marked billable can be billed. Add service, labour, material, or additional charges; all amounts are calculated and validated by the server.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <form className="cmp-feature-form cmp-billing-period-form" onSubmit={createBill}>
            <label>Completed billable task
              <select className="cmp-form-control" name="taskAssignmentId" onChange={(event) => setSelectedTaskAssignmentId(event.target.value)} required value={selectedTaskAssignmentId}>
                <option value="">Select complaint / task</option>
                {(eligibleQuery.data ?? [])
                  .filter((task) => !requestedComplaintId || task.complaint.id === requestedComplaintId)
                  .map((task) => <option key={task.id} value={task.id}>
                  {task.complaint.reference} · {task.complaint.title} — {task.complaint.clientProperty.clientProfile.user.displayName} · {task.complaint.clientProperty.property.name}
                </option>)}
              </select>
            </label>
            <label>Billing month<input className="cmp-form-control" defaultValue={currentBillingMonth()} name="billingMonth" type="month" required /></label>
            <div className="cmp-billing-lines">
                <strong>Charge lines</strong>
                {lineItems.map((line, index) => <div className="cmp-billing-line" key={line.key}>
                  <label>Charge type
                    <select className="cmp-form-control" onChange={(event) => updateLine(line.key, {
                      chargeType: event.target.value as BillLineDraft["chargeType"],
                      maintenanceServiceId: event.target.value === "SERVICE" ? line.maintenanceServiceId : ""
                    })} value={line.chargeType}>
                      {["SERVICE", "LABOUR", "MATERIAL", "ADDITIONAL"].map((type) => <option key={type} value={type}>{labelStatus(type)}</option>)}
                    </select>
                  </label>
                  {line.chargeType === "SERVICE" ? <label>Configured service
                    <select className="cmp-form-control" onChange={(event) => {
                      const service = servicesQuery.data?.find((candidate) => candidate.id === event.target.value);
                      updateLine(line.key, {
                        maintenanceServiceId: event.target.value,
                        ...(service ? {
                          description: service.name,
                          category: service.category.name,
                          unitPrice: service.pricing?.unitPrice ?? line.unitPrice
                        } : {})
                      });
                    }} value={line.maintenanceServiceId}>
                      <option value="">Select service</option>
                      {(servicesQuery.data ?? []).filter((service) => service.pricing).map((service) => <option key={service.id} value={service.id}>{service.name} · {formatMoney(service.pricing!.unitPrice, service.pricing!.currency)}</option>)}
                    </select>
                  </label> : null}
                  <label>Description<input className="cmp-form-control" maxLength={500} onChange={(event) => updateLine(line.key, { description: event.target.value })} value={line.description} required /></label>
                  <label>Category<input className="cmp-form-control" maxLength={100} onChange={(event) => updateLine(line.key, { category: event.target.value })} value={line.category} required /></label>
                  <label>Quantity<input className="cmp-form-control" min="1" max="1000" onChange={(event) => updateLine(line.key, { quantity: event.target.value })} type="number" value={line.quantity} required /></label>
                  <label>Unit price<input className="cmp-form-control" min="0.01" step="0.01" onChange={(event) => updateLine(line.key, { unitPrice: event.target.value })} type="number" value={line.unitPrice} required /></label>
                  <Button aria-label={`Remove charge line ${index + 1}`} disabled={lineItems.length === 1} onClick={() => setLineItems((lines) => lines.filter((candidate) => candidate.key !== line.key))} size="sm" type="button" variant="outline">Remove</Button>
                </div>)}
                <Button onClick={() => setLineItems((lines) => [...lines, newBillLine()])} size="sm" type="button" variant="outline">Add charge line</Button>
            </div>
            <label>Remarks<textarea className="cmp-form-control cmp-form-textarea" maxLength={2000} onChange={(event) => setRemarks(event.target.value)} rows={3} value={remarks} /></label>
            {permissionsQuery.data?.canApplyDiscount ? <label>Authorized discount<input className="cmp-form-control" min="0" onChange={(event) => setDiscount(event.target.value)} step="0.01" type="number" value={discount} /></label> : null}
            <label className="cmp-billing-checkbox"><input defaultChecked name="submitForVerification" type="checkbox" /> Submit for review immediately</label>
            <Button disabled={createMutation.isPending || !eligibleQuery.data?.length} type="submit">
              {createMutation.isPending ? "Creating…" : "Create complaint bill"}
            </Button>
          </form>
          {eligibleQuery.data?.length === 0 ? <p className="cmp-empty-note">There are no eligible completed tasks available for billing.</p> : null}
        </CardContent>
      </Card> : null}

      <Card>
        <CardHeader>
          <div>
            <CardTitle>{admin ? "Complaint-based bills" : "Bills and review queue"}</CardTitle>
            <CardDescription>Review is separate from creation; approved invoices are sent only after an authorized user explicitly issues them.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <label className="cmp-billing-client-filter">Status
            <select className="cmp-form-control" onChange={(event) => setStatus(event.target.value)} value={status}>
              <option value="">All statuses</option>
              {["DRAFT", "PENDING_VERIFICATION", "APPROVED", "CORRECTION_REQUIRED", "REJECTED", "ISSUED", "PAID", "PARTIALLY_PAID", "OVERDUE", "VOID"].map((value) =>
                <option key={value} value={value}>{labelStatus(value)}</option>
              )}
            </select>
          </label>
          <div className="cmp-feature-filters cmp-billing-filters">
            <label>Client<input className="cmp-form-control" onChange={(event) => setSearch(event.target.value)} placeholder="Name or email" value={search} /></label>
            <label>Billing month<input className="cmp-form-control" onChange={(event) => setMonth(event.target.value)} type="month" value={month} /></label>
          </div>
          <div className="cmp-workspace-table-wrap">
            <table className="cmp-table cmp-feature-table">
              <thead><tr><th>BILL</th><th>CLIENT / COMPLAINT</th><th>PERIOD</th><th>TOTAL</th><th>STATUS</th><th>ACTION</th></tr></thead>
              <tbody>
                {(billsQuery.data ?? []).map((bill) => <tr key={bill.id}>
                  <td><strong>{bill.invoiceNumber}</strong><small>{bill.items.length} charge line(s)</small></td>
                  <td>{bill.clientProfile.user.displayName}<small>{bill.complaint?.reference ?? "Complaint"} · {bill.items[0]?.propertySnapshot ?? "Property not recorded"}</small></td>
                  <td>{bill.periodStart.slice(0, 7)}</td>
                  <td>{formatMoney(bill.total, bill.currency)}</td>
                  <td><Badge variant={badgeVariant(bill.status)}>{labelStatus(bill.status)}</Badge></td>
                  <td><Button onClick={() => setSelectedId(bill.id)} size="sm" variant="outline">Details</Button></td>
                </tr>)}
                {billsQuery.data?.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={6}>No complaint bills match this filter.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {invoice ? <Card>
        <CardHeader>
          <div>
            <CardTitle>{invoice.invoiceNumber} · {invoice.clientProfile.user.displayName}</CardTitle>
            <CardDescription>{invoice.complaint?.reference ?? "Complaint"} · {invoice.periodStart.slice(0, 10)} – {invoice.periodEnd.slice(0, 10)} · Due {dateTime(invoice.dueAt)}</CardDescription>
          </div>
          <Badge variant={badgeVariant(invoice.status)}>{labelStatus(invoice.status)}</Badge>
        </CardHeader>
        <CardContent className="cmp-billing-detail">
          <div className="cmp-workspace-table-wrap">
            <table className="cmp-table cmp-feature-table">
              <thead><tr><th>DESCRIPTION</th><th>PROPERTY / UNIT</th><th>QTY</th><th>UNIT PRICE</th><th>AMOUNT</th></tr></thead>
              <tbody>{invoice.items.map((item) => <tr key={item.id}>
                <td>{item.descriptionSnapshot}<small>{item.serviceCategorySnapshot ?? item.chargeType}</small></td>
                <td>{item.propertySnapshot}</td><td>{item.quantity}</td>
                <td>{formatMoney(item.unitPrice, invoice.currency)}</td>
                <td>{formatMoney(item.lineTotal, invoice.currency)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <p className="cmp-empty-note">Generated {dateTime(invoice.createdAt)} · Client email: {invoice.clientProfile.user.email}</p>
          <p className="cmp-empty-note">
            Created by {invoice.createdBy?.displayName ?? "Authorized staff"}{invoice.createdBy?.role.code ? ` · ${labelStatus(invoice.createdBy.role.code)}` : ""}
            {invoice.items[0]?.propertySnapshot ? ` · ${invoice.items[0].propertySnapshot}` : ""}
          </p>
          {invoice.emailLogs.length ? <div className="cmp-billing-delivery">
            <strong>Email delivery history</strong>
            {invoice.emailLogs.map((log) => <span key={log.attempt}>Attempt {log.attempt}: {labelStatus(log.status)}{log.error ? ` · ${log.error}` : ""}</span>)}
          </div> : null}
          {["DRAFT", "CORRECTION_REQUIRED"].includes(invoice.status) ? <Button disabled={submitMutation.isPending} onClick={() => submitMutation.mutate(invoice.id)} type="button">
            <Check size={14} /> {submitMutation.isPending ? "Submitting…" : "Submit for verification"}
          </Button> : null}
          {canCreate && ["DRAFT", "CORRECTION_REQUIRED"].includes(invoice.status)
            ? <Button onClick={() => startEditing(invoice)} size="sm" type="button" variant="outline">Edit draft / correction</Button>
            : null}
          {editingInvoiceId === invoice.id ? <form className="cmp-feature-form cmp-billing-adjust-form" onSubmit={(event) => editBill(invoice, event)}>
            <strong>Edit charge lines and draft values</strong>
            <div className="cmp-billing-lines">
              {lineItems.map((line, index) => <div className="cmp-billing-line" key={line.key}>
                <label>Charge type
                  <select className="cmp-form-control" onChange={(event) => updateLine(line.key, {
                    chargeType: event.target.value as BillLineDraft["chargeType"],
                    maintenanceServiceId: event.target.value === "SERVICE" ? line.maintenanceServiceId : ""
                  })} value={line.chargeType}>
                    {["SERVICE", "LABOUR", "MATERIAL", "ADDITIONAL"].map((type) => <option key={type} value={type}>{labelStatus(type)}</option>)}
                  </select>
                </label>
                {line.chargeType === "SERVICE" ? <label>Configured service
                  <select className="cmp-form-control" onChange={(event) => {
                    const service = servicesQuery.data?.find((candidate) => candidate.id === event.target.value);
                    updateLine(line.key, {
                      maintenanceServiceId: event.target.value,
                      ...(service ? {
                        description: service.name,
                        category: service.category.name,
                        unitPrice: service.pricing?.unitPrice ?? line.unitPrice
                      } : {})
                    });
                  }} value={line.maintenanceServiceId}>
                    <option value="">Select service</option>
                    {(servicesQuery.data ?? []).filter((service) => service.pricing).map((service) => <option key={service.id} value={service.id}>{service.name} · {formatMoney(service.pricing!.unitPrice, service.pricing!.currency)}</option>)}
                  </select>
                </label> : null}
                <label>Description<input className="cmp-form-control" maxLength={500} onChange={(event) => updateLine(line.key, { description: event.target.value })} value={line.description} required /></label>
                <label>Category<input className="cmp-form-control" maxLength={100} onChange={(event) => updateLine(line.key, { category: event.target.value })} value={line.category} required /></label>
                <label>Quantity<input className="cmp-form-control" min="1" max="1000" onChange={(event) => updateLine(line.key, { quantity: event.target.value })} type="number" value={line.quantity} required /></label>
                <label>Unit price<input className="cmp-form-control" min="0.01" step="0.01" onChange={(event) => updateLine(line.key, { unitPrice: event.target.value })} type="number" value={line.unitPrice} required /></label>
                <Button aria-label={`Remove charge line ${index + 1}`} disabled={lineItems.length === 1} onClick={() => setLineItems((lines) => lines.filter((candidate) => candidate.key !== line.key))} size="sm" type="button" variant="outline">Remove</Button>
              </div>)}
              <Button onClick={() => setLineItems((lines) => [...lines, newBillLine()])} size="sm" type="button" variant="outline">Add charge line</Button>
            </div>
            <label>Discount<input className="cmp-form-control" disabled={!permissionsQuery.data?.canApplyDiscount} min="0" onChange={(event) => setDiscount(event.target.value)} step="0.01" type="number" value={discount} /></label>
            <label>Correction remarks<textarea className="cmp-form-control cmp-form-textarea" maxLength={2000} onChange={(event) => setRemarks(event.target.value)} rows={3} value={remarks} /></label>
            <div className="cmp-billing-actions">
              <Button disabled={updateMutation.isPending} type="submit">{updateMutation.isPending ? "Saving…" : "Save changes"}</Button>
              <Button onClick={() => setEditingInvoiceId("")} type="button" variant="outline">Cancel</Button>
            </div>
          </form> : null}
          {invoice.attachments.length ? <div className="cmp-billing-delivery">
            <strong>Supporting documents</strong>
            {invoice.attachments.map((attachment) => <Button key={attachment.id} onClick={() => void downloadAttachment(invoice, attachment.id, attachment.originalName)} size="sm" variant="outline">
              <Download size={13} /> {attachment.originalName}
            </Button>)}
          </div> : null}
          {["DRAFT", "CORRECTION_REQUIRED"].includes(invoice.status) ? <form className="cmp-feature-form cmp-billing-adjust-form" onSubmit={(event) => {
            event.preventDefault();
            const form = event.currentTarget;
            const files = (form.elements.namedItem("attachments") as HTMLInputElement).files;
            if (files?.length) uploadMutation.mutate({ invoiceId: invoice.id, files });
          }}>
            <strong><Paperclip size={14} /> Upload supporting documents</strong>
            <input className="cmp-form-control" multiple name="attachments" type="file" accept=".pdf,.jpg,.jpeg,.png,.webp,application/pdf,image/jpeg,image/png,image/webp" />
            <Button disabled={uploadMutation.isPending} size="sm" type="submit">Upload files</Button>
          </form> : null}
          {permissionsQuery.data?.canVerifyBills && invoice.status === "PENDING_VERIFICATION" ? <form className="cmp-feature-form cmp-billing-adjust-form" onSubmit={(event) => {
            event.preventDefault();
            reviewMutation.mutate({ invoiceId: invoice.id, action: "APPROVE" });
          }}>
            <strong>Review and verify this bill</strong>
            <Button disabled={reviewMutation.isPending} type="submit"><Check size={14} /> Approve bill</Button>
            <input className="cmp-form-control" onChange={(event) => setReviewReason(event.target.value)} placeholder="Reason required to reject or request a correction" value={reviewReason} />
            <div className="cmp-billing-actions">
              <Button disabled={!reviewReason.trim() || reviewMutation.isPending} onClick={() => reviewMutation.mutate({ invoiceId: invoice.id, action: "REQUEST_CORRECTION", reason: reviewReason })} size="sm" variant="outline">Request correction</Button>
              <Button disabled={!reviewReason.trim() || reviewMutation.isPending} onClick={() => reviewMutation.mutate({ invoiceId: invoice.id, action: "REJECT", reason: reviewReason })} size="sm" variant="destructive">Reject bill</Button>
            </div>
          </form> : null}
          {permissionsQuery.data?.canSendInvoices && invoice.status === "APPROVED" ? <Button disabled={sendMutation.isPending} onClick={() => {
            setSendClientProfileId(invoice.clientProfileId);
            setSendConfirmationInvoice(invoice);
          }} type="button">
            <Send size={14} /> {sendMutation.isPending ? "Issuing…" : "Issue invoice and email client"}
          </Button> : null}
          {permissionsQuery.data?.canSendInvoices && ["FAILED", "SENT"].includes(invoice.emailLogs[0]?.status ?? "") && invoice.status !== "VOID" ? <Button disabled={resendMutation.isPending} onClick={() => {
            const wasDelivered = invoice.emailLogs[0]?.status === "SENT";
            if (!wasDelivered || window.confirm("This invoice email was already delivered. Send another copy to the client?")) {
              resendMutation.mutate(invoice);
            }
          }} size="sm" variant="outline"><Send size={13} /> {invoice.emailLogs[0]?.status === "FAILED" ? "Retry email" : "Authorized resend"}</Button> : null}
          {invoice.verificationHistory.length ? <div className="cmp-billing-delivery">
            <strong>Review history</strong>
            {invoice.verificationHistory.map((item) => <span key={item.id}>
              {labelStatus(item.event)} · {item.actor.displayName} · {dateTime(item.createdAt)}{item.reason ? ` · ${item.reason}` : ""}
            </span>)}
          </div> : null}
        </CardContent>
      </Card> : null}
      {sendConfirmationInvoice ? <div aria-label="Confirm invoice delivery" aria-modal="true" className="fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog">
        <div className="max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl bg-white p-5 shadow-2xl sm:p-7">
          <h2 className="text-xl font-semibold text-slate-900">Confirm and send invoice</h2>
          <p className="mt-1 text-sm text-slate-600">Review the recipient and invoice preview before issuing this bill.</p>
          <div className="mt-5 grid gap-3 rounded-xl bg-slate-50 p-4 text-sm sm:grid-cols-2">
            <div><span className="text-slate-500">Invoice</span><strong className="block">{sendConfirmationInvoice.invoiceNumber}</strong></div>
            <div><span className="text-slate-500">Complaint</span><strong className="block">{sendConfirmationInvoice.complaint?.reference ?? "—"}</strong></div>
            <div><span className="text-slate-500">Property</span><strong className="block">{sendConfirmationInvoice.items[0]?.propertySnapshot ?? "—"}</strong></div>
            <div><span className="text-slate-500">Billing period / due date</span><strong className="block">{sendConfirmationInvoice.periodStart.slice(0, 7)} · {dateTime(sendConfirmationInvoice.dueAt)}</strong></div>
          </div>
          <label className="mt-4 block text-sm font-medium text-slate-700">Client and email
            <select className="cmp-form-control mt-1" onChange={(event) => setSendClientProfileId(event.target.value)} value={sendClientProfileId}>
              <option value={sendConfirmationInvoice.clientProfileId}>
                {sendConfirmationInvoice.clientProfile.user.displayName} · {sendConfirmationInvoice.clientProfile.user.email}
              </option>
            </select>
          </label>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b text-xs text-slate-500"><th className="py-2">Description</th><th className="py-2">Qty</th><th className="py-2 text-right">Amount</th></tr></thead>
              <tbody>{sendConfirmationInvoice.items.map((item) => <tr className="border-b last:border-0" key={item.id}>
                <td className="py-2">{item.descriptionSnapshot}<small className="block text-slate-500">{item.serviceCategorySnapshot ?? labelStatus(item.chargeType)}</small></td>
                <td className="py-2">{item.quantity}</td><td className="py-2 text-right">{formatMoney(item.lineTotal, sendConfirmationInvoice.currency)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="mt-4 space-y-1 border-t pt-3 text-sm">
            <p className="flex justify-between"><span>Subtotal</span><strong>{formatMoney(sendConfirmationInvoice.subtotal, sendConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between"><span>Tax</span><strong>{formatMoney(sendConfirmationInvoice.taxAmount, sendConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between"><span>Additional charges</span><strong>{formatMoney(sendConfirmationInvoice.additionalCharges, sendConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between"><span>Discount</span><strong>−{formatMoney(sendConfirmationInvoice.discount, sendConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between border-t pt-2 text-base"><span>Total payable</span><strong>{formatMoney(sendConfirmationInvoice.total, sendConfirmationInvoice.currency)}</strong></p>
          </div>
          <div className="mt-6 flex flex-col-reverse justify-end gap-2 sm:flex-row">
            <Button onClick={() => { setSendConfirmationInvoice(null); setSendClientProfileId(""); }} type="button" variant="outline">Cancel</Button>
            <Button disabled={sendMutation.isPending || sendClientProfileId !== sendConfirmationInvoice.clientProfileId} onClick={() => sendMutation.mutate({ invoice: sendConfirmationInvoice, clientProfileId: sendClientProfileId })} type="button">
              <Send size={14} /> {sendMutation.isPending ? "Sending…" : "Confirm & Send Invoice"}
            </Button>
          </div>
        </div>
      </div> : null}
    </section>
  );
}
