import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Download, FileText, Plus, Send, Settings2, Wrench, type LucideIcon } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card.js";
import { currentBillingMonth, ErrorNotice, formatMoney, PageHeading, dateTime } from "../../components/feature-page.js";
import { GlassTabs } from "../../components/ui/glass-tabs.js";
import { useToast } from "../../components/ui/toast.js";
import {
  apiDownload,
  apiGet,
  apiPatch,
  apiPost
} from "../../services/cmp-api.js";
import { ComplaintBillsPanel } from "./complaint-bills-panel.js";

interface InvoiceItem {
  id: string;
  descriptionSnapshot: string;
  serviceCategorySnapshot?: string | null;
  chargeType?: string;
  propertySnapshot: string;
  quantity: number;
  unitPrice: string;
  lineTotal: string;
}

interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  source?: "MONTHLY" | "COMPLAINT" | "VIOLATION_FINE";
  periodStart: string;
  periodEnd: string;
  status: string;
  currency: string;
  subtotal: string;
  taxPercent: string;
  taxAmount: string;
  additionalCharges: string;
  discount: string;
  total: string;
  generatedAt: string;
  dueAt: string;
  organizationNameSnapshot?: string | null;
  organizationContactEmail?: string | null;
  organizationContactPhone?: string | null;
  organizationAddressSnapshot?: string | null;
  complaint?: { reference: string } | null;
  clientProfile: { user: { displayName: string; email: string } };
  items: InvoiceItem[];
  adjustments: Array<{ type: "CHARGE" | "CREDIT"; amount: string; reason: string }>;
  payments: Array<{
    amount: string;
    reference: string | null;
    paymentMethod?: "CASH" | "BANK_TRANSFER" | "CARD" | "CHECK" | "ONLINE" | "OTHER";
    receiptNumber: string | null;
    receivedAt: string;
  }>;
  emailLogs: Array<{ attempt: number; status: string; error: string | null; attemptedAt: string; sentAt: string | null }>;
}

interface ServiceRow {
  id: string;
  name: string;
  description: string | null;
  isActive: boolean;
  category: { id: string; name: string };
  pricing: { unitPrice: string; currency: string; updatedAt: string } | null;
}

interface WorkRow {
  id: string;
  reference: string;
  title: string;
  billable: boolean;
  billableQuantity: number;
  maintenanceServiceId: string | null;
  resolvedAt: string | null;
  clientProperty: {
    property: { code: string; name: string };
    clientProfile: { user: { displayName: string } };
  };
}

interface BillingSettings {
  currency: string;
  contactEmail: string | null;
  contactPhone: string | null;
  organizationAddress: string | null;
  taxPercent: string;
  discountPercent: string;
  dueDays: number;
  billingDay: number;
  autoIssue: boolean;
  managerCanCreateBills: boolean;
  managerCanVerifyBills: boolean;
  managerCanSendInvoices: boolean;
  fieldWorkerCanCreateBills: boolean;
}

interface BillingSummary {
  month: string;
  currency: string;
  invoiceCount: number;
  draftCount: number;
  issuedCount: number;
  paidCount: number;
  partiallyPaidCount: number;
  overdueCount: number;
  totalInvoiced: string;
  totalPaid: string;
  outstanding: string;
}

interface BillingProperty {
  id: string;
  name: string;
  code: string;
}

interface InvoicePreview {
  clientProfileId: string;
  clientName: string;
  clientEmail: string;
  itemCount: number;
  subtotal: string;
  taxAmount: string;
  additionalCharges: string;
  discount: string;
  total: string;
  currency: string;
}

interface ClientBillingSummary {
  totalInvoices: number;
  pendingPayments: number;
  paidInvoices: number;
  outstandingAmount: string;
  currency: string;
}

const billingTabs = [
  { value: "configuration", label: "Configuration" },
  { value: "operations", label: "Services & work" },
  { value: "invoices", label: "Invoices" },
  { value: "complaint-bills", label: "Complaint bills" }
] as const;

function statusVariant(status: string): "success" | "warning" | "danger" | "primary" | "outline" {
  if (status === "PAID") return "success";
  if (status === "OVERDUE" || status === "PARTIALLY_PAID") return "warning";
  if (status === "VOID") return "danger";
  if (status === "ISSUED") return "primary";
  return "outline";
}

function displayStatus(status: string): string {
  return status.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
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

async function downloadInvoice(invoiceId: string, invoiceNumber: string, audience: "admin" | "client") {
  const path = audience === "admin"
    ? `/admin/billing/invoices/${invoiceId}/pdf`
    : `/client/invoices/${invoiceId}/pdf`;
  const blob = await apiDownload(path);
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${invoiceNumber}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function previousMonthPeriod(): { start: string; end: string } {
  const [year, month] = currentBillingMonth().split("-").map(Number);
  const first = new Date(Date.UTC(year, month - 2, 1));
  const last = new Date(Date.UTC(year, month - 1, 0));
  return {
    start: first.toISOString().slice(0, 10),
    end: last.toISOString().slice(0, 10)
  };
}

export function BillingManagementPage() {
  const client = useQueryClient();
  const toast = useToast();
  const initialPeriod = previousMonthPeriod();
  const [periodStart, setPeriodStart] = useState(initialPeriod.start);
  const [periodEnd, setPeriodEnd] = useState(initialPeriod.end);
  const [search, setSearch] = useState("");
  const [month, setMonth] = useState("");
  const [status, setStatus] = useState("");
  const [propertyId, setPropertyId] = useState("");
  const [activeSection, setActiveSection] = useState("configuration");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
  const [issueConfirmationInvoice, setIssueConfirmationInvoice] = useState<InvoiceRow | null>(null);
  const [preview, setPreview] = useState<InvoicePreview[] | null>(null);

  const settingsQuery = useQuery({
    queryKey: ["billing-settings"],
    queryFn: () => apiGet<{ data: BillingSettings }>("/admin/billing/settings").then((result) => result.data),
    enabled: activeSection === "configuration"
  });
  const servicesQuery = useQuery({
    queryKey: ["billing-services"],
    queryFn: () => apiGet<{ data: ServiceRow[] }>("/admin/billing/services").then((result) => result.data),
    enabled: activeSection === "operations"
  });
  const workQuery = useQuery({
    queryKey: ["billing-completed-work"],
    queryFn: () => apiGet<{ data: WorkRow[] }>("/admin/billing/completed-work").then((result) => result.data),
    enabled: activeSection === "operations"
  });
  const propertiesQuery = useQuery({
    queryKey: ["billing-properties"],
    queryFn: () => apiGet<{ data: BillingProperty[] }>("/admin/billing/properties").then((result) => result.data),
    enabled: activeSection === "invoices"
  });
  const summaryQuery = useQuery({
    queryKey: ["billing-summary", month],
    queryFn: () => apiGet<{ data: BillingSummary }>(`/admin/billing/summary${month ? `?month=${month}` : ""}`).then((result) => result.data),
    enabled: activeSection === "invoices"
  });
  const invoiceParams = new URLSearchParams();
  if (search.trim()) invoiceParams.set("search", search.trim());
  if (month) invoiceParams.set("month", month);
  if (status) invoiceParams.set("status", status);
  if (propertyId) invoiceParams.set("propertyId", propertyId);
  const invoiceQuery = useQuery({
    queryKey: ["admin-invoices", search, month, status, propertyId],
    queryFn: () => apiGet<{ data: InvoiceRow[] }>(`/admin/billing/invoices?${invoiceParams}`).then((result) => result.data),
    enabled: activeSection === "invoices"
  });
  const selectedInvoice = invoiceQuery.data?.find((invoice) => invoice.id === selectedInvoiceId);
  async function downloadAdminInvoice(invoice: InvoiceRow) {
    try {
      await downloadInvoice(invoice.id, invoice.invoiceNumber, "admin");
    } catch (error) {
      toast({
        tone: "error",
        title: "Invoice download failed",
        detail: error instanceof Error ? error.message : "Please try again."
      });
    }
  }

  const refreshBilling = async () => {
    await Promise.all([
      client.invalidateQueries({ queryKey: ["admin-invoices"] }),
      client.invalidateQueries({ queryKey: ["billing-completed-work"] }),
      client.invalidateQueries({ queryKey: ["billing-services"] }),
      client.invalidateQueries({ queryKey: ["billing-settings"] }),
      client.invalidateQueries({ queryKey: ["billing-summary"] }),
      client.invalidateQueries({ queryKey: ["billing-properties"] })
    ]);
  };
  const settingsMutation = useMutation({
    mutationFn: (input: {
      contactEmail: string | null;
      contactPhone: string | null;
      organizationAddress: string | null;
      taxPercent: number;
      discountPercent: number;
      dueDays: number;
      billingDay: number;
      autoIssue: boolean;
      managerCanCreateBills: boolean;
      managerCanVerifyBills: boolean;
      managerCanSendInvoices: boolean;
      fieldWorkerCanCreateBills: boolean;
    }) => apiPatch("/admin/billing/settings", input),
    onSuccess: async () => { toast({ tone: "success", title: "Billing settings saved" }); await refreshBilling(); }
  });
  const createServiceMutation = useMutation({
    mutationFn: (input: { category: string; name: string; description: string; unitPrice: number }) =>
      apiPost("/admin/billing/services", input),
    onSuccess: async () => { toast({ tone: "success", title: "Maintenance service added" }); await refreshBilling(); }
  });
  const updateServiceMutation = useMutation({
    mutationFn: (input: { serviceId: string; unitPrice: number }) =>
      apiPatch(`/admin/billing/services/${input.serviceId}`, { unitPrice: input.unitPrice }),
    onSuccess: async () => { toast({ tone: "success", title: "Service price updated" }); await refreshBilling(); }
  });
  const workMutation = useMutation({
    mutationFn: (input: { complaintId: string; billable: boolean; maintenanceServiceId?: string; quantity?: number }) =>
      apiPatch(`/admin/billing/completed-work/${input.complaintId}`, input),
    onSuccess: async () => { toast({ tone: "success", title: "Billing eligibility updated" }); await refreshBilling(); }
  });
  const previewMutation = useMutation({
    mutationFn: () => apiPost<{ data: InvoicePreview[] }>("/admin/billing/invoices/preview", { periodStart, periodEnd }),
    onSuccess: (result) => setPreview(result.data)
  });
  const generateMutation = useMutation({
    mutationFn: () => apiPost<{ data: { created: number; regenerated: number; skippedFinalized: number } }>(
      "/admin/billing/invoices/generate",
      { periodStart, periodEnd }
    ),
    onSuccess: async (result) => {
      setPreview(null);
      toast({
        tone: "success",
        title: "Draft invoices generated",
        detail: `${result.data.created} created · ${result.data.regenerated} regenerated · ${result.data.skippedFinalized} already finalized`
      });
      await refreshBilling();
    }
  });
  const issueMutation = useMutation({
    mutationFn: (invoiceId: string) => apiPost(`/admin/billing/invoices/${invoiceId}/issue`, {}),
    onSuccess: async () => {
      setIssueConfirmationInvoice(null);
      toast({ tone: "success", title: "Invoice finalized" });
      await refreshBilling();
    }
  });
  const resendMutation = useMutation({
    mutationFn: (input: { invoiceId: string; confirmResend: boolean }) =>
      apiPost(`/admin/billing/invoices/${input.invoiceId}/email/resend`, { confirmResend: input.confirmResend }),
    onSuccess: async () => { toast({ tone: "success", title: "Email resend attempted" }); await refreshBilling(); }
  });
  const adjustmentMutation = useMutation({
    mutationFn: (input: { invoiceId: string; type: "CHARGE" | "CREDIT"; amount: number; reason: string }) =>
      apiPost(`/admin/billing/invoices/${input.invoiceId}/adjustments`, input),
    onSuccess: async () => { toast({ tone: "success", title: "Invoice adjustment recorded" }); await refreshBilling(); }
  });
  const paymentMutation = useMutation({
    mutationFn: (input: {
      invoiceId: string;
      amount: number;
      reference: string;
      paymentMethod: "CASH" | "BANK_TRANSFER" | "CARD" | "CHECK" | "ONLINE" | "OTHER";
      receiptNumber: string;
    }) =>
      apiPost(`/admin/billing/invoices/${input.invoiceId}/payments`, input),
    onSuccess: async () => { toast({ tone: "success", title: "Payment recorded" }); await refreshBilling(); }
  });

  function saveSettings(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    settingsMutation.mutate({
      contactEmail: String(form.get("contactEmail")).trim() || null,
      contactPhone: String(form.get("contactPhone")).trim() || null,
      organizationAddress: String(form.get("organizationAddress")).trim() || null,
      taxPercent: Number(form.get("taxPercent")),
      discountPercent: Number(form.get("discountPercent")),
      dueDays: Number(form.get("dueDays")),
      billingDay: Number(form.get("billingDay")),
      autoIssue: form.get("autoIssue") === "on",
      managerCanCreateBills: form.get("managerCanCreateBills") === "on",
      managerCanVerifyBills: form.get("managerCanVerifyBills") === "on",
      managerCanSendInvoices: form.get("managerCanSendInvoices") === "on",
      fieldWorkerCanCreateBills: form.get("fieldWorkerCanCreateBills") === "on"
    });
  }

  function addService(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    createServiceMutation.mutate({
      category: String(form.get("category")),
      name: String(form.get("name")),
      description: String(form.get("description")),
      unitPrice: Number(form.get("unitPrice"))
    }, { onSuccess: () => formElement.reset() });
  }

  function submitAdjustment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedInvoice) return;
    const form = new FormData(event.currentTarget);
    adjustmentMutation.mutate({
      invoiceId: selectedInvoice.id,
      type: String(form.get("type")) as "CHARGE" | "CREDIT",
      amount: Number(form.get("amount")),
      reason: String(form.get("reason"))
    });
  }

  function submitPayment(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedInvoice) return;
    const form = new FormData(event.currentTarget);
    paymentMutation.mutate({
      invoiceId: selectedInvoice.id,
      amount: Number(form.get("amount")),
      reference: String(form.get("reference")),
      paymentMethod: String(form.get("paymentMethod")) as "CASH" | "BANK_TRANSFER" | "CARD" | "CHECK" | "ONLINE" | "OTHER",
      receiptNumber: String(form.get("receiptNumber"))
    });
  }

  const errors = [
    settingsMutation.error, createServiceMutation.error, updateServiceMutation.error, workMutation.error,
    previewMutation.error, generateMutation.error, issueMutation.error, resendMutation.error,
    adjustmentMutation.error, paymentMutation.error
  ];

  return (
    <>
      <PageHeading
        description="Configure prices, review approved billable work, and preview, generate, and manage client invoices."
        eyebrow="FINANCE"
        title="Billing & Invoices"
      />
      <GlassTabs
        id="admin-billing"
        items={billingTabs}
        label="Billing sections"
        onValueChange={setActiveSection}
        value={activeSection}
      />
      <div
        aria-labelledby={`admin-billing-tab-${billingTabs.findIndex((tab) => tab.value === activeSection)}`}
        className="cmp-glass-tab-panel"
        id="admin-billing-panel"
        role="tabpanel"
        tabIndex={0}
      >
      {errors.map((error, index) => <ErrorNotice error={error} key={index} />)}
      {activeSection === "invoices" ? <ErrorNotice error={summaryQuery.error ?? propertiesQuery.error} /> : null}
      {activeSection === "invoices" && summaryQuery.data ? <div className="cmp-billing-summary-grid">
        <div><span>Invoices · {summaryQuery.data.month}</span><strong>{summaryQuery.data.invoiceCount}</strong></div>
        <div><span>Total invoiced</span><strong>{formatMoney(summaryQuery.data.totalInvoiced, summaryQuery.data.currency)}</strong></div>
        <div><span>Payments received</span><strong>{formatMoney(summaryQuery.data.totalPaid, summaryQuery.data.currency)}</strong></div>
        <div><span>Outstanding · {summaryQuery.data.overdueCount} overdue</span><strong>{formatMoney(summaryQuery.data.outstanding, summaryQuery.data.currency)}</strong></div>
      </div> : null}

      {activeSection === "configuration" ? <Card>
        <CardHeader><div><CardTitle><Settings2 size={17} /> Billing configuration</CardTitle><CardDescription>Tax, discounts, due dates, and the organization’s monthly schedule.</CardDescription></div></CardHeader>
        <CardContent>
          {settingsQuery.error ? <ErrorNotice error={settingsQuery.error} /> : null}
          {settingsQuery.data?.currency === "PKR"
            ? <p className="cmp-billing-currency-note">Billing currency: Pakistani Rupee (PKR). Existing invoice amounts are preserved.</p>
            : settingsQuery.data
              ? <p className="cmp-access-note" role="status">This organization’s existing billing currency is {settingsQuery.data.currency}. Historical amounts are left unchanged; converting records to PKR requires an audited migration.</p>
              : null}
          <form className="cmp-feature-form cmp-billing-settings-form" key={JSON.stringify(settingsQuery.data ?? null)} onSubmit={saveSettings}>
            <label>Tax rate (%)<input className="cmp-form-control" defaultValue={settingsQuery.data?.taxPercent ?? "0"} max="100" min="0" name="taxPercent" step="0.01" type="number" /></label>
            <label>Discount (%)<input className="cmp-form-control" defaultValue={settingsQuery.data?.discountPercent ?? "0"} max="100" min="0" name="discountPercent" step="0.01" type="number" /></label>
            <label>Due after (days)<input className="cmp-form-control" defaultValue={settingsQuery.data?.dueDays ?? 14} max="365" min="1" name="dueDays" type="number" /></label>
            <label>Billing day<input className="cmp-form-control" defaultValue={settingsQuery.data?.billingDay ?? 1} max="31" min="1" name="billingDay" type="number" /></label>
            <label>Organization billing address<input className="cmp-form-control" defaultValue={settingsQuery.data?.organizationAddress ?? ""} name="organizationAddress" /></label>
            <label>Billing contact email<input className="cmp-form-control" defaultValue={settingsQuery.data?.contactEmail ?? ""} name="contactEmail" type="email" /></label>
            <label>Billing contact phone<input className="cmp-form-control" defaultValue={settingsQuery.data?.contactPhone ?? ""} name="contactPhone" type="tel" /></label>
            <label className="cmp-billing-checkbox"><input defaultChecked={settingsQuery.data?.autoIssue ?? false} name="autoIssue" type="checkbox" /> Generate monthly invoice drafts automatically</label>
            <label className="cmp-billing-checkbox"><input defaultChecked={settingsQuery.data?.managerCanCreateBills ?? true} name="managerCanCreateBills" type="checkbox" /> Allow managers to create complaint bills</label>
            <label className="cmp-billing-checkbox"><input defaultChecked={settingsQuery.data?.managerCanVerifyBills ?? true} name="managerCanVerifyBills" type="checkbox" /> Allow managers to review complaint bills</label>
            <label className="cmp-billing-checkbox"><input defaultChecked={settingsQuery.data?.managerCanSendInvoices ?? true} name="managerCanSendInvoices" type="checkbox" /> Allow managers to send approved invoices</label>
            <label className="cmp-billing-checkbox"><input defaultChecked={settingsQuery.data?.fieldWorkerCanCreateBills ?? false} name="fieldWorkerCanCreateBills" type="checkbox" /> Allow field workers to create complaint bills</label>
            <Button disabled={settingsMutation.isPending} type="submit">Save settings</Button>
          </form>
        </CardContent>
      </Card> : null}

      {activeSection === "operations" ? <div className="cmp-dashboard-grid cmp-workspace-dashboard-grid cmp-billing-grid">
        <Card>
          <CardHeader><div><CardTitle><Wrench size={17} /> Service pricing</CardTitle><CardDescription>Configure the prices used when draft invoices are calculated.</CardDescription></div></CardHeader>
          <CardContent>
            <form className="cmp-feature-form cmp-billing-create-form" onSubmit={addService}>
              <label>Category<input className="cmp-form-control" name="category" placeholder="Plumbing" required /></label>
              <label>Service name<input className="cmp-form-control" name="name" placeholder="Plumbing repair" required /></label>
              <label>Description<input className="cmp-form-control" name="description" /></label>
              <label>Unit price<input className="cmp-form-control" min="0.01" name="unitPrice" step="0.01" type="number" required /></label>
              <Button disabled={createServiceMutation.isPending} type="submit"><Plus size={14} /> Add service</Button>
            </form>
            <ErrorNotice error={servicesQuery.error} />
            <div className="cmp-workspace-table-wrap cmp-billing-service-table">
              <table className="cmp-table cmp-feature-table">
                <thead><tr><th>SERVICE</th><th>CATEGORY</th><th>PRICE</th><th>UPDATE PRICE</th></tr></thead>
                <tbody>
                  {(servicesQuery.data ?? []).map((service) => (
                    <tr key={service.id}>
                      <td><strong>{service.name}</strong>{!service.isActive ? <small>Inactive</small> : null}</td>
                      <td>{service.category.name}</td>
                      <td>{service.pricing ? formatMoney(service.pricing.unitPrice, service.pricing.currency) : "Not priced"}</td>
                      <td>
                        <form className="cmp-billing-price-form" onSubmit={(event) => {
                          event.preventDefault();
                          const form = new FormData(event.currentTarget);
                          updateServiceMutation.mutate({ serviceId: service.id, unitPrice: Number(form.get("unitPrice")) });
                        }}>
                          <input aria-label={`New price for ${service.name}`} className="cmp-form-control" defaultValue={service.pricing?.unitPrice ?? ""} min="0.01" name="unitPrice" step="0.01" type="number" required />
                          <Button aria-label={`Update ${service.name} price`} size="sm" type="submit">Save</Button>
                        </form>
                      </td>
                    </tr>
                  ))}
                  {servicesQuery.data?.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={4}>No billable services configured yet.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader><div><CardTitle>Approved completed work</CardTitle><CardDescription>Only Admin-verified completed work can be marked billable.</CardDescription></div></CardHeader>
          <CardContent className="flush">
            <ErrorNotice error={workQuery.error} />
            <div className="cmp-workspace-table-wrap">
              <table className="cmp-table cmp-feature-table">
                <thead><tr><th>WORK</th><th>CLIENT / PROPERTY</th><th>BILLABLE SERVICE</th></tr></thead>
                <tbody>
                  {(workQuery.data ?? []).map((work) => (
                    <tr key={work.id}>
                      <td><strong>{work.title}</strong><small>{work.reference} · Verified {work.resolvedAt ? dateTime(work.resolvedAt) : ""}</small></td>
                      <td>{work.clientProperty.clientProfile.user.displayName}<small>{work.clientProperty.property.name} · {work.clientProperty.property.code}</small></td>
                      <td>
                        {work.billable
                          ? <div className="cmp-billing-work-action"><Badge variant="success">Billable</Badge><Button onClick={() => workMutation.mutate({ complaintId: work.id, billable: false })} size="sm" variant="outline">Remove</Button></div>
                          : <form className="cmp-billing-work-form" onSubmit={(event) => {
                              event.preventDefault();
                              const form = new FormData(event.currentTarget);
                              workMutation.mutate({
                                complaintId: work.id,
                                billable: true,
                                maintenanceServiceId: String(form.get("serviceId")),
                                quantity: Number(form.get("quantity"))
                              });
                            }}>
                              <select aria-label={`Service for ${work.title}`} className="cmp-form-control" defaultValue={work.maintenanceServiceId ?? ""} name="serviceId" required>
                                <option value="" disabled>Select service</option>
                                {(servicesQuery.data ?? []).filter((service) => service.isActive && service.pricing).map((service) => <option key={service.id} value={service.id}>{service.name}</option>)}
                              </select>
                              <input aria-label={`Quantity for ${work.title}`} className="cmp-form-control" defaultValue={work.billableQuantity} min="1" name="quantity" type="number" />
                              <Button disabled={workMutation.isPending} size="sm" type="submit">Mark billable</Button>
                            </form>}
                      </td>
                    </tr>
                  ))}
                  {workQuery.data?.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={3}>No verified, unbilled completed work is waiting for billing configuration.</td></tr> : null}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      </div> : null}

      {activeSection === "invoices" ? <>
      <Card>
        <CardHeader><div><CardTitle><FileText size={17} /> Generate monthly invoices</CardTitle><CardDescription>Preview amounts before saving draft invoices. Existing draft invoices for the period can be regenerated.</CardDescription></div></CardHeader>
        <CardContent>
          <form className="cmp-feature-form cmp-billing-period-form" onSubmit={(event) => { event.preventDefault(); previewMutation.mutate(); }}>
            <label>Billing period starts<input className="cmp-form-control" onChange={(event) => setPeriodStart(event.target.value)} type="date" value={periodStart} required /></label>
            <label>Billing period ends<input className="cmp-form-control" onChange={(event) => setPeriodEnd(event.target.value)} type="date" value={periodEnd} required /></label>
            <Button disabled={previewMutation.isPending} type="submit">Preview invoices</Button>
          </form>
          {preview ? <>
            <div className="cmp-billing-preview-summary"><strong>Preview: {preview.length} active clients</strong><span>{preview.reduce((sum, invoice) => sum + invoice.itemCount, 0)} billable services</span><span>{formatMoney(preview.reduce((sum, invoice) => sum + Number(invoice.total), 0), preview[0]?.currency ?? settingsQuery.data?.currency ?? "PKR")} total</span></div>
            <div className="cmp-workspace-table-wrap">
              <table className="cmp-table cmp-feature-table">
                <thead><tr><th>CLIENT</th><th>SERVICES</th><th>SUBTOTAL</th><th>TAX</th><th>DISCOUNT</th><th>TOTAL</th></tr></thead>
                <tbody>
                  {preview.map((entry) => <tr key={entry.clientProfileId}>
                    <td>{entry.clientName}<small>{entry.clientEmail}</small></td><td>{entry.itemCount}</td>
                    <td>{formatMoney(entry.subtotal, entry.currency)}</td><td>{formatMoney(entry.taxAmount, entry.currency)}</td>
                    <td>{formatMoney(entry.discount, entry.currency)}</td><td><strong>{formatMoney(entry.total, entry.currency)}</strong></td>
                  </tr>)}
                </tbody>
              </table>
            </div>
            <Button disabled={generateMutation.isPending || previewMutation.isPending} onClick={() => generateMutation.mutate()} type="button">
              {generateMutation.isPending ? "Generating…" : "Generate draft invoices"}
            </Button>
          </> : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader><div><CardTitle>Organization invoices</CardTitle><CardDescription>Search, filter, finalize, email, and review payment status.</CardDescription></div></CardHeader>
        <CardContent>
          <div className="cmp-feature-filters cmp-billing-filters">
            <label>Search client<input className="cmp-form-control" onChange={(event) => setSearch(event.target.value)} placeholder="Name or email" value={search} /></label>
            <label>Billing month<input className="cmp-form-control" onChange={(event) => setMonth(event.target.value)} type="month" value={month} /></label>
            <label>Status<select className="cmp-form-control" onChange={(event) => setStatus(event.target.value)} value={status}><option value="">All statuses</option>{["DRAFT", "ISSUED", "PARTIALLY_PAID", "PAID", "OVERDUE", "VOID"].map((value) => <option key={value} value={value}>{displayStatus(value)}</option>)}</select></label>
            <label>Property<select className="cmp-form-control" onChange={(event) => setPropertyId(event.target.value)} value={propertyId}><option value="">All properties</option>{(propertiesQuery.data ?? []).map((property) => <option key={property.id} value={property.id}>{property.name} · {property.code}</option>)}</select></label>
          </div>
          <ErrorNotice error={invoiceQuery.error} />
          <div className="cmp-workspace-table-wrap">
            <table className="cmp-table cmp-feature-table">
              <thead><tr><th>INVOICE</th><th>CLIENT</th><th>PERIOD</th><th>TOTAL</th><th>DUE</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
              <tbody>
                {(invoiceQuery.data ?? []).map((invoice) => <tr key={invoice.id}>
                  <td><strong>{invoice.invoiceNumber}</strong><small>{invoice.items.length} service lines</small></td>
                  <td>{invoice.clientProfile.user.displayName}<small>{invoice.clientProfile.user.email}</small></td>
                  <td>{invoice.periodStart.slice(0, 7)}</td>
                  <td>{formatMoney(invoice.total, invoice.currency)}</td>
                  <td>{dateTime(invoice.dueAt)}</td>
                  <td><Badge variant={statusVariant(invoice.status)}>{displayStatus(invoice.status)}</Badge></td>
                  <td><div className="cmp-billing-actions">
                    <Button onClick={() => setSelectedInvoiceId(invoice.id)} size="sm" variant="outline">Details</Button>
                    {invoice.status === "DRAFT" ? <Button disabled={issueMutation.isPending} onClick={() => setIssueConfirmationInvoice(invoice)} size="sm">Finalize</Button> : null}
                    {invoice.status !== "DRAFT" && invoice.status !== "VOID" && ["FAILED", "SENT"].includes(invoice.emailLogs[0]?.status ?? "") ? <Button aria-label={`Resend invoice ${invoice.invoiceNumber}`} disabled={resendMutation.isPending} onClick={() => {
                      const wasDelivered = invoice.emailLogs[0]?.status === "SENT";
                      if (!wasDelivered || window.confirm("This invoice email was already delivered. Send another copy to the client?")) {
                        resendMutation.mutate({ invoiceId: invoice.id, confirmResend: wasDelivered });
                      }
                    }} size="sm" variant="outline"><Send size={13} /></Button> : null}
                    {invoice.status !== "DRAFT" && invoice.status !== "VOID" ? <Button aria-label={`Download invoice ${invoice.invoiceNumber}`} onClick={() => void downloadAdminInvoice(invoice)} size="sm" variant="outline"><Download size={13} /></Button> : null}
                  </div></td>
                </tr>)}
                {invoiceQuery.data?.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={7}>No invoices match these filters.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {selectedInvoice ? <Card>
        <CardHeader><div><CardTitle>{selectedInvoice.invoiceNumber} · {selectedInvoice.clientProfile.user.displayName}</CardTitle><CardDescription>{selectedInvoice.periodStart.slice(0, 10)} – {selectedInvoice.periodEnd.slice(0, 10)} · {displayStatus(selectedInvoice.status)}</CardDescription></div></CardHeader>
        <CardContent className="cmp-billing-detail">
          <div className="cmp-workspace-table-wrap">
            <table className="cmp-table cmp-feature-table"><thead><tr><th>SERVICE</th><th>PROPERTY / UNIT</th><th>QTY</th><th>PRICE</th><th>LINE TOTAL</th></tr></thead>
              <tbody>{selectedInvoice.items.map((item) => <tr key={item.id}><td>{item.descriptionSnapshot}</td><td>{item.propertySnapshot}</td><td>{item.quantity}</td><td>{formatMoney(item.unitPrice, selectedInvoice.currency)}</td><td>{formatMoney(item.lineTotal, selectedInvoice.currency)}</td></tr>)}</tbody>
            </table>
          </div>
          <div className="cmp-billing-totals">
            <span>Subtotal <strong>{formatMoney(selectedInvoice.subtotal, selectedInvoice.currency)}</strong></span>
            <span>Tax ({selectedInvoice.taxPercent}%) <strong>{formatMoney(selectedInvoice.taxAmount, selectedInvoice.currency)}</strong></span>
            <span>Additional charges <strong>{formatMoney(selectedInvoice.additionalCharges, selectedInvoice.currency)}</strong></span>
            <span>Discount <strong>-{formatMoney(selectedInvoice.discount, selectedInvoice.currency)}</strong></span>
            <span>Total payable <strong>{formatMoney(selectedInvoice.total, selectedInvoice.currency)}</strong></span>
          </div>
          <div className="cmp-billing-delivery">
            <strong>Email delivery</strong>
            {selectedInvoice.emailLogs.map((log) => <span key={log.attempt}>Attempt {log.attempt}: {displayStatus(log.status)}{log.error ? ` · ${log.error}` : ""}</span>)}
            {selectedInvoice.emailLogs.length === 0 ? <span>Not emailed (draft)</span> : null}
          </div>
          {selectedInvoice.status === "DRAFT" ? <form className="cmp-feature-form cmp-billing-adjust-form" onSubmit={submitAdjustment}>
            <strong>Draft invoice charge or credit</strong>
            <select className="cmp-form-control" name="type"><option value="CHARGE">Additional charge</option><option value="CREDIT">Discount / credit</option></select>
            <input className="cmp-form-control" min="0.01" name="amount" placeholder="Amount" step="0.01" type="number" required />
            <input className="cmp-form-control" name="reason" placeholder="Description" required />
            <Button disabled={adjustmentMutation.isPending} size="sm" type="submit">Add adjustment</Button>
          </form> : null}
          {selectedInvoice.status !== "DRAFT" && selectedInvoice.status !== "VOID" && selectedInvoice.status !== "PAID" ? <form className="cmp-feature-form cmp-billing-adjust-form" onSubmit={submitAdjustment}>
            <strong>Post an adjustment (original invoice totals remain unchanged)</strong>
            <select className="cmp-form-control" name="type"><option value="CHARGE">Debit / additional charge</option><option value="CREDIT">Credit</option></select>
            <input className="cmp-form-control" min="0.01" name="amount" placeholder="Amount" step="0.01" type="number" required />
            <input className="cmp-form-control" name="reason" placeholder="Description" required />
            <Button disabled={adjustmentMutation.isPending} size="sm" type="submit">Post adjustment</Button>
          </form> : null}
          {selectedInvoice.status !== "DRAFT" && selectedInvoice.status !== "VOID" && selectedInvoice.status !== "PAID" ? <form className="cmp-feature-form cmp-billing-adjust-form" onSubmit={submitPayment}>
            <strong>Record received payment</strong>
            <input className="cmp-form-control" min="0.01" name="amount" placeholder="Amount" step="0.01" type="number" required />
            <input className="cmp-form-control" name="reference" placeholder="Payment reference (optional)" />
            <select className="cmp-form-control" name="paymentMethod" defaultValue="OTHER">
              <option value="CASH">Cash</option>
              <option value="BANK_TRANSFER">Bank transfer</option>
              <option value="CARD">Card</option>
              <option value="CHECK">Check</option>
              <option value="ONLINE">Online</option>
              <option value="OTHER">Other</option>
            </select>
            <input className="cmp-form-control" maxLength={40} name="receiptNumber" placeholder="Receipt number (optional)" />
            <Button disabled={paymentMutation.isPending} size="sm" type="submit">Record payment</Button>
          </form> : null}
        </CardContent>
      </Card> : null}
      </> : null}
      {activeSection === "complaint-bills" ? <ComplaintBillsPanel admin /> : null}
      {issueConfirmationInvoice ? <div aria-label="Confirm invoice delivery" aria-modal="true" className="cmp-modal-backdrop fixed inset-0 z-50 grid place-items-center bg-slate-950/55 p-4" role="dialog">
        <div className="cmp-modal max-h-[90dvh] w-full max-w-2xl overflow-y-auto rounded-2xl p-5 sm:p-7">
          <h2 className="text-xl font-semibold text-slate-900">Confirm and send invoice</h2>
          <p className="mt-1 text-sm text-slate-600">Finalizing this draft issues the invoice and emails the client.</p>
          <div className="cmp-modal-summary mt-5 grid gap-3 p-4 text-sm sm:grid-cols-2">
            <div><span className="text-slate-500">Invoice</span><strong className="block">{issueConfirmationInvoice.invoiceNumber}</strong></div>
            <div><span className="text-slate-500">Billing period</span><strong className="block">{issueConfirmationInvoice.periodStart.slice(0, 7)}</strong></div>
            <div><span className="text-slate-500">Client and email</span><strong className="block">{issueConfirmationInvoice.clientProfile.user.displayName} · {issueConfirmationInvoice.clientProfile.user.email}</strong></div>
            <div><span className="text-slate-500">Due date</span><strong className="block">{dateTime(issueConfirmationInvoice.dueAt)}</strong></div>
          </div>
          <div className="mt-5 overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b text-xs text-slate-500"><th className="py-2">Description</th><th className="py-2">Property</th><th className="py-2">Qty</th><th className="py-2 text-right">Amount</th></tr></thead>
              <tbody>{issueConfirmationInvoice.items.map((item) => <tr className="border-b last:border-0" key={item.id}>
                <td className="py-2">{item.descriptionSnapshot}</td><td className="py-2">{item.propertySnapshot}</td><td className="py-2">{item.quantity}</td>
                <td className="py-2 text-right">{formatMoney(item.lineTotal, issueConfirmationInvoice.currency)}</td>
              </tr>)}</tbody>
            </table>
          </div>
          <div className="mt-4 space-y-1 border-t pt-3 text-sm">
            <p className="flex justify-between"><span>Subtotal</span><strong>{formatMoney(issueConfirmationInvoice.subtotal, issueConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between"><span>Tax</span><strong>{formatMoney(issueConfirmationInvoice.taxAmount, issueConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between"><span>Additional charges</span><strong>{formatMoney(issueConfirmationInvoice.additionalCharges, issueConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between"><span>Discount</span><strong>−{formatMoney(issueConfirmationInvoice.discount, issueConfirmationInvoice.currency)}</strong></p>
            <p className="flex justify-between border-t pt-2 text-base"><span>Total payable</span><strong>{formatMoney(issueConfirmationInvoice.total, issueConfirmationInvoice.currency)}</strong></p>
          </div>
          <div className="mt-6 flex flex-col-reverse justify-end gap-2 sm:flex-row">
            <Button onClick={() => setIssueConfirmationInvoice(null)} type="button" variant="outline">Cancel</Button>
            <Button disabled={issueMutation.isPending} onClick={() => issueMutation.mutate(issueConfirmationInvoice.id)} type="button">
              <Send size={14} /> {issueMutation.isPending ? "Sending…" : "Confirm & Send Invoice"}
            </Button>
          </div>
        </div>
      </div> : null}
      </div>
    </>
  );
}

export function ClientInvoicesPage() {
  const toast = useToast();
  const [month, setMonth] = useState("");
  const [selectedInvoiceId, setSelectedInvoiceId] = useState("");
  const summaryQuery = useQuery({
    queryKey: ["client-billing-summary"],
    queryFn: () => apiGet<{ data: ClientBillingSummary }>("/client/billing-summary").then((result) => result.data)
  });
  const query = useQuery({
    queryKey: ["client-invoices", month],
    queryFn: () => apiGet<{ data: InvoiceRow[] }>(`/client/invoices${month ? `?month=${month}` : ""}`).then((result) => result.data)
  });
  const selectedInvoice = query.data?.find((invoice) => invoice.id === selectedInvoiceId);

  async function download(invoice: InvoiceRow) {
    try {
      await downloadInvoice(invoice.id, invoice.invoiceNumber, "client");
    } catch (error) {
      toast({ tone: "error", title: "Invoice download failed", detail: error instanceof Error ? error.message : "Please try again." });
    }
  }

  return (
    <>
      <PageHeading description="View your monthly and complaint-related invoices, detailed service charges, due dates, and payment status." eyebrow="YOUR ACCOUNT" title="My Bills & Invoices" />
      <ErrorNotice error={summaryQuery.error} />
      <div className="cmp-stat-grid cmp-workspace-client-stats">
        <SummaryCard detail="All issued and approved invoices" icon={FileText} title="Invoices" value={summaryQuery.data?.totalInvoices ?? "—"} />
        <SummaryCard detail="Issued balances awaiting payment" icon={Send} title="Payments due" tone="amber" value={summaryQuery.data?.pendingPayments ?? "—"} />
        <SummaryCard detail="Total issued balance outstanding" icon={Wrench} title="Outstanding" tone="teal" value={summaryQuery.data ? formatMoney(summaryQuery.data.outstandingAmount, summaryQuery.data.currency) : "—"} />
        <SummaryCard detail="Successfully paid invoices" icon={Download} title="Paid" tone="green" value={summaryQuery.data?.paidInvoices ?? "—"} />
      </div>
      <Card>
        <CardHeader><div><CardTitle>Your invoices</CardTitle><CardDescription>Monthly and complaint-related invoices are private to your account.</CardDescription></div></CardHeader>
        <CardContent>
          <label className="cmp-billing-client-filter">Billing month<input className="cmp-form-control" onChange={(event) => setMonth(event.target.value)} type="month" value={month} /></label>
          <ErrorNotice error={query.error} />
          <div className="cmp-workspace-table-wrap">
            <table className="cmp-table cmp-feature-table">
              <thead><tr><th>INVOICE</th><th>PERIOD</th><th>GENERATED</th><th>DUE</th><th>AMOUNT</th><th>STATUS</th><th>ACTIONS</th></tr></thead>
              <tbody>
                {(query.data ?? []).map((invoice) => <tr key={invoice.id}>
                  <td><strong>{invoice.invoiceNumber}</strong><small>{invoice.complaint?.reference ?? `${invoice.items.length} service lines`}</small></td>
                  <td>{invoice.periodStart.slice(0, 7)}</td><td>{dateTime(invoice.generatedAt)}</td><td>{dateTime(invoice.dueAt)}</td>
                  <td>{formatMoney(invoice.total, invoice.currency)}</td><td><Badge variant={statusVariant(invoice.status)}>{displayStatus(invoice.status)}</Badge></td>
                  <td><div className="cmp-billing-actions"><Button onClick={() => setSelectedInvoiceId(invoice.id)} size="sm" variant="outline">Details</Button>{invoice.status !== "DRAFT" && invoice.status !== "VOID" ? <Button aria-label={`Download invoice ${invoice.invoiceNumber}`} onClick={() => void download(invoice)} size="sm"><Download size={13} /> PDF</Button> : null}</div></td>
                </tr>)}
                {query.data?.length === 0 ? <tr><td className="cmp-empty-cell" colSpan={7}>No invoices have been generated for this billing period.</td></tr> : null}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>
      {selectedInvoice ? <Card>
        <CardHeader><div><CardTitle>{selectedInvoice.invoiceNumber}</CardTitle><CardDescription>{selectedInvoice.periodStart.slice(0, 10)} – {selectedInvoice.periodEnd.slice(0, 10)} · Generated {dateTime(selectedInvoice.generatedAt)} · Due {dateTime(selectedInvoice.dueAt)}</CardDescription></div></CardHeader>
        <CardContent className="cmp-billing-detail">
          {selectedInvoice.status === "APPROVED" ? <p className="cmp-empty-note" role="status">This invoice is approved and available for review. It is not payable yet because email delivery has not completed.</p> : null}
          <div className="cmp-workspace-table-wrap">
            <table className="cmp-table cmp-feature-table"><thead><tr><th>SERVICE</th><th>PROPERTY / UNIT</th><th>QTY</th><th>PRICE</th><th>AMOUNT</th></tr></thead>
              <tbody>{selectedInvoice.items.map((item) => <tr key={item.id}><td>{item.descriptionSnapshot}</td><td>{item.propertySnapshot}</td><td>{item.quantity}</td><td>{formatMoney(item.unitPrice, selectedInvoice.currency)}</td><td>{formatMoney(item.lineTotal, selectedInvoice.currency)}</td></tr>)}</tbody>
            </table>
          </div>
          <p className="cmp-empty-note">
            {selectedInvoice.organizationNameSnapshot ?? "Community Maintenance Portal"}
            {selectedInvoice.organizationContactEmail ? ` · ${selectedInvoice.organizationContactEmail}` : ""}
            {selectedInvoice.complaint?.reference ? ` · Complaint ${selectedInvoice.complaint.reference}` : ""}
          </p>
          <div className="cmp-billing-totals">
            <span>Subtotal <strong>{formatMoney(selectedInvoice.subtotal, selectedInvoice.currency)}</strong></span>
            <span>Tax ({selectedInvoice.taxPercent}%) <strong>{formatMoney(selectedInvoice.taxAmount, selectedInvoice.currency)}</strong></span>
            <span>Additional charges <strong>{formatMoney(selectedInvoice.additionalCharges, selectedInvoice.currency)}</strong></span>
            <span>Discount <strong>-{formatMoney(selectedInvoice.discount, selectedInvoice.currency)}</strong></span>
            <span>Total payable <strong>{formatMoney(selectedInvoice.total, selectedInvoice.currency)}</strong></span>
          </div>
          <Button onClick={() => void download(selectedInvoice)} size="sm"><Download size={14} /> Download PDF</Button>
        </CardContent>
      </Card> : null}
    </>
  );
}
