import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Camera as CameraPlugin, CameraDirection, CameraResultType, CameraSource } from "@capacitor/camera";
import { Capacitor as CapacitorRuntime } from "@capacitor/core";
import { AlertTriangle, ArrowLeft, ChevronLeft, ChevronRight, Camera as CameraIcon, FileImage, Plus, RotateCcw, Send, ShieldCheck, Trash2 } from "lucide-react";
import { type ChangeEvent, type FormEvent, useEffect, useRef, useState } from "react";
import { Link, useParams } from "react-router-dom";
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
import {
  apiBaseUrl,
  apiGet,
  apiPatch,
  apiPost,
  apiUpload
} from "../../services/cmp-api.js";
import { dateTime, ErrorNotice, PageHeading } from "../../components/feature-page.js";

type ViolationStatus =
  | "REPORTED"
  | "UNDER_REVIEW"
  | "WARNING_ISSUED"
  | "ACTION_REQUIRED"
  | "RESOLVED"
  | "CLOSED";

interface ViolationListItem {
  id: string;
  category: string;
  categoryId: string;
  categorySnapshot: string;
  title: string;
  status: ViolationStatus;
  issuedAt: string | null;
  dueAt: string | null;
  createdAt: string;
  clientProperty: {
    property: { id: string; code: string; name: string };
    clientProfile: { user: { id: string; displayName: string; email: string } };
  };
}

interface ViolationListResult {
  violations: ViolationListItem[];
  pagination: { page: number; pageSize: number; total: number; totalPages: number };
}

interface ViolationHistoryItem {
  id: string;
  eventType: string;
  fromStatus: ViolationStatus | null;
  toStatus: ViolationStatus | null;
  note: string | null;
  visibleToClient?: boolean;
  createdAt: string;
  actor: { displayName: string };
}

interface ViolationDetail extends ViolationListItem {
  description: string;
  locationDescription: string;
  occurredAt: string;
  reporterRemarks: string | null;
  allowClientResponse: boolean;
  resolvedAt: string | null;
  closedAt: string | null;
  warnings: Array<{
    id: string;
    title: string;
    noticeText: string;
    dueAt: string | null;
    status: "ACTIVE" | "ACKNOWLEDGED" | "EXPIRED" | "VOID";
    acknowledgedAt: string | null;
    createdAt: string;
  }>;
  fines: Array<{
    id: string;
    amount: string;
    currency: string;
    reason: string;
    status: "PENDING_APPROVAL" | "APPROVED" | "REJECTED" | "VOID";
    dueAt: string | null;
    approvedAt: string | null;
    rejectedAt: string | null;
    rejectionReason: string | null;
    createdAt: string;
    invoice?: { id: string; status: string; invoiceNumber: string } | null;
  }>;
  appeals: Array<{
    id: string;
    reason: string;
    status: "SUBMITTED" | "UNDER_REVIEW" | "ACCEPTED" | "REJECTED" | "WITHDRAWN";
    reviewNote: string | null;
    submittedAt: string;
    decidedAt: string | null;
    withdrawnAt: string | null;
  }>;
  attachments: Array<{
    id: string;
    originalName: string;
    contentType: string;
    sizeBytes: number;
    createdAt: string;
  }>;
  history: ViolationHistoryItem[];
}

interface ViolationOption {
  id: string;
  clientProfile: {
    clientNumber: string;
    user: { id: string; displayName: string; email: string };
  };
  property: { id: string; code: string; name: string; addressLine1: string; city: string };
}

interface ViolationCategoryOption {
  id: string;
  code: string;
  name: string;
  description: string | null;
  isActive: boolean;
}
function label(value: string): string {
  return value.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function localDateTimeValue(date: Date): string {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

interface FieldWorkerViolationOptions {
  clientProperties: ViolationOption[];
  categories: ViolationCategoryOption[];
}

interface PendingViolationPhoto {
  id: string;
  file: File;
  previewUrl: string;
}

async function optimizeViolationImage(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / bitmap.width, 1600 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the selected image.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("The image could not be optimized."));
      }, "image/jpeg", 0.82);
    });
    return new File([blob], `violation-evidence-${Date.now()}.jpg`, {
      type: "image/jpeg",
      lastModified: Date.now()
    });
  } finally {
    bitmap.close();
  }
}

function isViolationCameraCancellation(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

function violationStatusVariant(status: ViolationStatus): "success" | "warning" | "danger" | "primary" | "outline" {
  return status === "CLOSED" || status === "RESOLVED"
    ? "success"
    : status === "WARNING_ISSUED" || status === "ACTION_REQUIRED"
      ? "warning"
      : status === "UNDER_REVIEW"
        ? "primary"
        : status === "REPORTED"
          ? "outline"
          : "danger";
}

function violationImageUrl(violationId: string, attachmentId: string): string {
  return `${apiBaseUrl}/violations/${violationId}/attachments/${attachmentId}`;
}

export function AdminViolationManagementPage({ canManageCategories = false }: { canManageCategories?: boolean }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("");
  const [category, setCategory] = useState("");
  const [page, setPage] = useState(1);
  const [showForm, setShowForm] = useState(false);
  const [files, setFiles] = useState<File[]>([]);
  const params = new URLSearchParams();
  if (search.trim()) params.set("search", search.trim());
  if (status) params.set("status", status);
  if (category) params.set("categoryId", category);
  params.set("page", String(page));
  params.set("pageSize", "25");
  const violationQuery = useQuery({
    queryKey: ["admin-violations", search, status, category, page],
    queryFn: () => apiGet<{ data: ViolationListResult }>(`/admin/violations?${params}`).then((result) => result.data)
  });
  const optionsQuery = useQuery({
    queryKey: ["violation-options"],
    queryFn: () => apiGet<{ data: ViolationOption[] }>("/admin/violations/options").then((result) => result.data)
  });
  const categoriesQuery = useQuery({
    queryKey: ["violation-categories"],
    queryFn: () => apiGet<{ data: ViolationCategoryOption[] }>("/admin/violation-categories").then((result) => result.data)
  });
  const createMutation = useMutation({
    mutationFn: (formData: FormData) =>
      apiUpload<{ data: { id: string } }>("/admin/violations", formData).then((result) => result.data),
    onSuccess: async () => {
      toast({ tone: "success", title: "Violation notice registered" });
      setShowForm(false);
      setFiles([]);
      setPage(1);
      await queryClient.invalidateQueries({ queryKey: ["admin-violations"] });
    }
  });
  const categoryMutation = useMutation({
    mutationFn: (input: { name: string; description: string }) =>
      apiPost<{ data: ViolationCategoryOption }>("/admin/violation-categories", input).then((result) => result.data),
    onSuccess: async () => {
      toast({ tone: "success", title: "Violation category added" });
      await queryClient.invalidateQueries({ queryKey: ["violation-categories"] });
    }
  });
  const categoryStatusMutation = useMutation({
    mutationFn: (input: { categoryId: string; isActive: boolean }) =>
      apiPatch(`/admin/violation-categories/${input.categoryId}`, { isActive: input.isActive }),
    onSuccess: async () => {
      toast({ tone: "success", title: "Violation category updated" });
      await queryClient.invalidateQueries({ queryKey: ["violation-categories"] });
    }
  });
  const categoryUpdateMutation = useMutation({
    mutationFn: (input: { categoryId: string; name: string; description: string }) =>
      apiPatch(`/admin/violation-categories/${input.categoryId}`, {
        name: input.name,
        description: input.description
      }),
    onSuccess: async () => {
      toast({ tone: "success", title: "Violation category saved" });
      await queryClient.invalidateQueries({ queryKey: ["violation-categories"] });
    }
  });

  function changeFiles(event: ChangeEvent<HTMLInputElement>) {
    setFiles(Array.from(event.target.files ?? []).slice(0, 5));
  }

  function createNotice(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const dueAt = String(form.get("dueAt") ?? "");
    const formData = new FormData();
    formData.set("clientPropertyId", String(form.get("clientPropertyId") ?? ""));
    formData.set("categoryId", String(form.get("categoryId") ?? ""));
    formData.set("title", String(form.get("title") ?? ""));
    formData.set("description", String(form.get("description") ?? ""));
    formData.set("locationDescription", String(form.get("locationDescription") ?? ""));
    formData.set("occurredAt", new Date(String(form.get("occurredAt") ?? "")).toISOString());
    formData.set("reporterRemarks", String(form.get("reporterRemarks") ?? ""));
    formData.set("allowClientResponse", form.has("allowClientResponse") ? "true" : "false");
    if (dueAt) formData.set("dueAt", new Date(dueAt).toISOString());
    for (const file of files) formData.append("images", file);
    createMutation.mutate(formData);
  }

  return (
    <>
      <PageHeading
        action={<Button onClick={() => setShowForm((open) => !open)}><Plus size={15} /> Register violation</Button>}
        description="Record premises notices, issue warnings, and track corrective actions."
        eyebrow="COMMUNITY COMPLIANCE"
        title="Violation management"
      />
      <ErrorNotice error={violationQuery.error ?? optionsQuery.error ?? categoriesQuery.error ?? createMutation.error} />
      {showForm
        ? <Card className="cmp-management-form-card">
            <CardHeader><div><CardTitle>Register a premises violation</CardTitle><CardDescription>Record when and where the incident occurred and attach evidence if available.</CardDescription></div></CardHeader>
            <CardContent>
              <form className="cmp-feature-form" onSubmit={createNotice}>
                <div className="cmp-form-grid">
                  <label>
                    Client and property
                    <select className="cmp-form-control" name="clientPropertyId" required>
                      <option value="">Choose resident and unit</option>
                      {(optionsQuery.data ?? []).map((option) => (
                        <option key={option.id} value={option.id}>
                          {option.clientProfile.user.displayName} · {option.property.name} ({option.property.code})
                        </option>
                      ))}
                    </select>
                  </label>
                  <label>
                    Category
                    <select className="cmp-form-control" name="categoryId" required>
                      <option value="">Choose a category</option>
                      {(categoriesQuery.data ?? []).filter((item) => item.isActive).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                    </select>
                  </label>
                  <label>
                    Location within property
                    <input className="cmp-form-control" maxLength={250} minLength={2} name="locationDescription" placeholder="Building, floor, unit, or shared area" required />
                  </label>
                  <label>
                    Occurred at
                    <input className="cmp-form-control" defaultValue={localDateTimeValue(new Date())} max={localDateTimeValue(new Date())} name="occurredAt" required type="datetime-local" />
                  </label>
                  <label className="cmp-form-wide">
                    Notice title
                    <input className="cmp-form-control" maxLength={180} minLength={5} name="title" placeholder="Briefly identify the issue" required />
                  </label>
                  <label className="cmp-form-wide">
                    Description
                    <textarea className="cmp-form-control cmp-form-textarea" maxLength={10_000} minLength={10} name="description" placeholder="Describe the reported behavior and applicable premises rule." required rows={4} />
                  </label>
                  <label className="cmp-form-wide">
                    Reporter remarks <span className="cmp-optional-label">Optional</span>
                    <textarea className="cmp-form-control cmp-form-textarea" maxLength={2000} name="reporterRemarks" placeholder="Additional facts, witnesses, or context" rows={3} />
                  </label>
                  <label>
                    Corrective action deadline
                    <input className="cmp-form-control" min={new Date(Date.now() + 60_000).toISOString().slice(0, 16)} name="dueAt" type="datetime-local" />
                  </label>
                  <label className="cmp-checkbox-field">
                    <input name="allowClientResponse" type="checkbox" />
                    Allow the client to submit a response
                  </label>
                  <label className="cmp-form-wide">
                    Evidence photographs <span className="cmp-optional-label">Optional · up to 5 images, 5 MB each</span>
                    <span className="cmp-file-picker">
                      <FileImage size={18} />
                      <input accept="image/jpeg,image/png,image/webp" multiple onChange={changeFiles} type="file" />
                      <span>{files.length ? `${files.length} image${files.length === 1 ? "" : "s"} selected` : "Choose JPEG, PNG, or WebP evidence"}</span>
                    </span>
                  </label>
                </div>
                <div className="cmp-form-actions">
                  <Button onClick={() => setShowForm(false)} type="button" variant="outline">Cancel</Button>
                  <Button disabled={createMutation.isPending || optionsQuery.isPending || categoriesQuery.isPending} type="submit">
                    {createMutation.isPending ? "Registering..." : "Register notice"}
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        : null}
      <Card className="cmp-filter-card">
        <CardContent className="cmp-feature-filters cmp-management-filters">
          <label className="cmp-filter-search">
            <span>Search violations</span>
            <input className="cmp-form-control" onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Title, resident, property..." value={search} />
          </label>
          <label>
            Status
            <select className="cmp-form-control" onChange={(event) => { setStatus(event.target.value); setPage(1); }} value={status}>
              <option value="">All statuses</option>
              {(["REPORTED", "UNDER_REVIEW", "WARNING_ISSUED", "ACTION_REQUIRED", "RESOLVED", "CLOSED"] as ViolationStatus[]).map((item) => (
                <option key={item} value={item}>{label(item)}</option>
              ))}
            </select>
          </label>
          <label>
            Category
            <select className="cmp-form-control" onChange={(event) => { setCategory(event.target.value); setPage(1); }} value={category}>
              <option value="">All categories</option>
              {(categoriesQuery.data ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}{item.isActive ? "" : " (inactive)"}</option>)}
            </select>
          </label>
        </CardContent>
      </Card>
      {canManageCategories
        ? <Card>
            <CardHeader><div><CardTitle>Violation categories</CardTitle><CardDescription>Manage the categories available to field workers and administrative reviewers.</CardDescription></div></CardHeader>
            <CardContent>
              <form
                className="cmp-feature-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  const form = new FormData(event.currentTarget);
                  categoryMutation.mutate({
                    name: String(form.get("name") ?? "").trim(),
                    description: String(form.get("description") ?? "").trim()
                  });
                  event.currentTarget.reset();
                }}
              >
                <div className="cmp-form-grid">
                  <label>
                    Category name
                    <input className="cmp-form-control" maxLength={120} minLength={2} name="name" required />
                  </label>
                  <label>
                    Description
                    <input className="cmp-form-control" maxLength={500} name="description" />
                  </label>
                  <div className="cmp-form-actions">
                    <Button disabled={categoryMutation.isPending} type="submit">
                      {categoryMutation.isPending ? "Adding..." : "Add category"}
                    </Button>
                  </div>
                </div>
              </form>
              {categoryMutation.error ? <ErrorNotice error={categoryMutation.error} /> : null}
              <ul className="cmp-management-list">
                {(categoriesQuery.data ?? []).map((item) => (
                  <li className="cmp-management-list-item" key={item.id}>
                    <form
                      className="cmp-form-grid"
                      onSubmit={(event) => {
                        event.preventDefault();
                        const values = new FormData(event.currentTarget);
                        categoryUpdateMutation.mutate({
                          categoryId: item.id,
                          name: String(values.get("name") ?? "").trim(),
                          description: String(values.get("description") ?? "").trim()
                        });
                      }}
                    >
                      <label>
                        Category name
                        <input className="cmp-form-control" defaultValue={item.name} maxLength={120} minLength={2} name="name" required />
                      </label>
                      <label>
                        Description
                        <input className="cmp-form-control" defaultValue={item.description ?? ""} maxLength={500} name="description" />
                      </label>
                      <div className="cmp-form-actions">
                        <Button disabled={categoryUpdateMutation.isPending} size="sm" type="submit" variant="outline">Save</Button>
                        <Button
                          disabled={categoryStatusMutation.isPending}
                          onClick={() => categoryStatusMutation.mutate({ categoryId: item.id, isActive: !item.isActive })}
                          size="sm"
                          type="button"
                          variant="outline"
                        >
                          {item.isActive ? "Deactivate" : "Activate"}
                        </Button>
                      </div>
                    </form>
                  </li>
                ))}
              </ul>
              {categoryStatusMutation.error ? <ErrorNotice error={categoryStatusMutation.error} /> : null}
              {categoryUpdateMutation.error ? <ErrorNotice error={categoryUpdateMutation.error} /> : null}
            </CardContent>
          </Card>
        : null}
      <Card className="cmp-complaint-table-card">
        <CardHeader><div><CardTitle>Premises notices</CardTitle><CardDescription>{violationQuery.data?.pagination.total ?? 0} notices</CardDescription></div><AlertTriangle className="cmp-muted-text" size={18} /></CardHeader>
        <CardContent className="flush">
          <ViolationTable violations={violationQuery.data?.violations ?? []} audience="ADMIN" loading={violationQuery.isPending} />
          <div className="cmp-feature-pagination">
            <span>Page {violationQuery.data?.pagination.page ?? 1} of {violationQuery.data?.pagination.totalPages || 1}</span>
            <div>
              <Button aria-label="Previous page" disabled={page <= 1 || violationQuery.isFetching} onClick={() => setPage((current) => Math.max(1, current - 1))} size="sm" variant="outline"><ChevronLeft size={14} /> Previous</Button>
              <Button aria-label="Next page" disabled={!violationQuery.data?.pagination.totalPages || page >= violationQuery.data.pagination.totalPages || violationQuery.isFetching} onClick={() => setPage((current) => current + 1)} size="sm" variant="outline">Next <ChevronRight size={14} /></Button>
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  );
}

export function FieldWorkerViolationReportPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const nativeCamera = CapacitorRuntime.isNativePlatform();
  const formRef = useRef<HTMLFormElement>(null);
  const browserFileInput = useRef<HTMLInputElement>(null);
  const previewUrls = useRef(new Set<string>());
  const [search, setSearch] = useState("");
  const [selectedClientId, setSelectedClientId] = useState("");
  const [selectedClientPropertyId, setSelectedClientPropertyId] = useState("");
  const [pendingPhotos, setPendingPhotos] = useState<PendingViolationPhoto[]>([]);
  const [retakeId, setRetakeId] = useState<string | null>(null);
  const [permissionHelp, setPermissionHelp] = useState(false);

  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
    previewUrls.current.clear();
  }, []);
  const optionsQuery = useQuery({
    queryKey: ["field-worker-violation-options", search],
    queryFn: () => apiGet<{ data: FieldWorkerViolationOptions }>(
      `/staff/violations/options?search=${encodeURIComponent(search)}`
    ).then((result) => result.data)
  });
  const createMutation = useMutation({
    mutationFn: (formData: FormData) =>
      apiUpload<{ data: { id: string } }>("/staff/violations", formData).then((result) => result.data),
    onSuccess: async () => {
      toast({ tone: "success", title: "Violation report submitted for review" });
      formRef.current?.reset();
      for (const photo of pendingPhotos) {
        URL.revokeObjectURL(photo.previewUrl);
        previewUrls.current.delete(photo.previewUrl);
      }
      setPendingPhotos([]);
      setSelectedClientId("");
      setSelectedClientPropertyId("");
      await queryClient.invalidateQueries({ queryKey: ["field-worker-violations"] });
    },
    onError: (error) => {
      toast({
        tone: "error",
        title: "Violation report upload failed",
        detail: error instanceof Error ? error.message : "Check your connection and retry."
      });
    }
  });
  const clientProperties = optionsQuery.data?.clientProperties ?? [];
  const clientProfiles = Array.from(
    new Map(clientProperties.map((item) => [item.clientProfile.user.id, item.clientProfile])).values()
  );
  const selectedClientProperties = clientProperties.filter(
    (item) => item.clientProfile.user.id === selectedClientId
  );

  async function queueViolationPhoto(file: File, replaceId?: string) {
    const optimized = await optimizeViolationImage(file);
    const previewUrl = URL.createObjectURL(optimized);
    previewUrls.current.add(previewUrl);
    const photo: PendingViolationPhoto = {
      id: crypto.randomUUID(),
      file: optimized,
      previewUrl
    };
    setPendingPhotos((current) => {
      if (!replaceId) return [...current, photo];
      const previous = current.find((item) => item.id === replaceId);
      if (previous) {
        URL.revokeObjectURL(previous.previewUrl);
        previewUrls.current.delete(previous.previewUrl);
      }
      return current.map((item) => item.id === replaceId ? photo : item);
    });
  }

  async function openViolationCamera(replaceId?: string) {
    if (!nativeCamera) {
      setRetakeId(replaceId ?? null);
      browserFileInput.current?.click();
      return;
    }
    try {
      let permission = await CameraPlugin.checkPermissions();
      if (permission.camera !== "granted") {
        permission = await CameraPlugin.requestPermissions({ permissions: ["camera"] });
      }
      if (permission.camera !== "granted") {
        setPermissionHelp(true);
        return;
      }
      setPermissionHelp(false);
      const photo = await CameraPlugin.getPhoto({
        source: CameraSource.Camera,
        resultType: CameraResultType.Uri,
        direction: CameraDirection.Rear,
        quality: 82,
        width: 1600,
        height: 1600,
        correctOrientation: true,
        allowEditing: false,
        saveToGallery: false
      });
      if (!photo.webPath) throw new Error("The camera did not return an image.");
      const response = await fetch(photo.webPath);
      if (!response.ok) throw new Error("The captured photo could not be read.");
      const blob = await response.blob();
      await queueViolationPhoto(new File([blob], `violation-camera-${Date.now()}.jpg`, {
        type: blob.type || "image/jpeg",
        lastModified: Date.now()
      }), replaceId);
    } catch (error) {
      if (isViolationCameraCancellation(error)) return;
      toast({
        tone: "error",
        title: "Camera unavailable",
        detail: error instanceof Error ? error.message : "Check camera permissions and try again."
      });
    }
  }

  async function chooseViolationPhotos(event: ChangeEvent<HTMLInputElement>) {
    const remaining = retakeId ? 1 : Math.max(0, 5 - pendingPhotos.length);
    const files = Array.from(event.target.files ?? []).slice(0, remaining);
    event.target.value = "";
    try {
      for (const file of files) await queueViolationPhoto(file, retakeId ?? undefined);
    } catch (error) {
      toast({
        tone: "error",
        title: "Photo could not be prepared",
        detail: error instanceof Error ? error.message : "Please try another image."
      });
    } finally {
      setRetakeId(null);
    }
  }

  function removeViolationPhoto(photo: PendingViolationPhoto) {
    URL.revokeObjectURL(photo.previewUrl);
    previewUrls.current.delete(photo.previewUrl);
    setPendingPhotos((current) => current.filter((item) => item.id !== photo.id));
  }

  function submitReport(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pendingPhotos.length === 0) {
      toast({
        tone: "error",
        title: "Evidence photograph required",
        detail: "Capture or select at least one photograph before submitting."
      });
      return;
    }
    const fields = new FormData(event.currentTarget);
    const formData = new FormData();
    for (const name of ["clientPropertyId", "categoryId", "title", "description", "locationDescription", "reporterRemarks"]) {
      formData.set(name, String(fields.get(name) ?? ""));
    }
    formData.set("occurredAt", new Date(String(fields.get("occurredAt") ?? "")).toISOString());
    for (const photo of pendingPhotos) formData.append("images", photo.file, photo.file.name);
    createMutation.mutate(formData);
  }

  return (
    <>
      <PageHeading
        description="Submit a documented premises incident to the community administrator for review."
        eyebrow="FIELD OPERATIONS"
        title="Report a violation"
      />
      <ErrorNotice error={optionsQuery.error ?? createMutation.error} />
      <Card className="cmp-management-form-card">
        <CardHeader>
          <div>
            <CardTitle>Incident report</CardTitle>
            <CardDescription>Choose the affected resident and property. At least one clear evidence photograph is required.</CardDescription>
          </div>
        </CardHeader>
        <CardContent>
          <form className="cmp-feature-form" onSubmit={submitReport} ref={formRef}>
            <label className="cmp-filter-search">
              Find a client or property
              <input
                autoComplete="off"
                className="cmp-form-control"
                maxLength={120}
                onChange={(event) => {
                  setSearch(event.target.value);
                  setSelectedClientId("");
                  setSelectedClientPropertyId("");
                }}
                placeholder="Search client name, email, client number, or property"
                value={search}
              />
            </label>
            <div className="cmp-form-grid">
              <label>
                Client
                <select
                  className="cmp-form-control"
                  onChange={(event) => {
                    setSelectedClientId(event.target.value);
                    setSelectedClientPropertyId("");
                  }}
                  required
                  value={selectedClientId}
                >
                  <option value="">Choose a client</option>
                  {clientProfiles.map((profile) => (
                    <option key={profile.user.id} value={profile.user.id}>
                      {profile.user.displayName} · {profile.clientNumber}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Property or unit
                <select
                  className="cmp-form-control"
                  name="clientPropertyId"
                  onChange={(event) => setSelectedClientPropertyId(event.target.value)}
                  required
                  value={selectedClientPropertyId}
                >
                  <option value="">Choose a property</option>
                  {selectedClientProperties.map((item) => (
                    <option key={item.id} value={item.id}>
                      {item.property.name} ({item.property.code})
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Category
                <select className="cmp-form-control" name="categoryId" required>
                  <option value="">Choose a category</option>
                  {(optionsQuery.data?.categories ?? []).map((item) => (
                    <option key={item.id} value={item.id}>{item.name}</option>
                  ))}
                </select>
              </label>
              <label>
                Incident location
                <input className="cmp-form-control" maxLength={250} minLength={2} name="locationDescription" placeholder="Building, floor, unit, or shared area" required />
              </label>
              <label>
                Date and time observed
                <input className="cmp-form-control" defaultValue={localDateTimeValue(new Date())} max={localDateTimeValue(new Date())} name="occurredAt" required type="datetime-local" />
              </label>
              <label className="cmp-form-wide">
                Report title
                <input className="cmp-form-control" maxLength={180} minLength={5} name="title" placeholder="Summarize the incident" required />
              </label>
              <label className="cmp-form-wide">
                Incident description
                <textarea className="cmp-form-control cmp-form-textarea" maxLength={10_000} minLength={10} name="description" placeholder="Describe what happened and any relevant community policy." required rows={4} />
              </label>
              <label className="cmp-form-wide">
                Reporter remarks <span className="cmp-optional-label">Optional</span>
                <textarea className="cmp-form-control cmp-form-textarea" maxLength={2000} name="reporterRemarks" placeholder="Witness details or additional context" rows={3} />
              </label>
              <div className="cmp-form-wide">
                <strong>Evidence photographs</strong>
                <span className="cmp-optional-label"> Required · up to 5 optimized images, 5 MB each</span>
                <Button
                  className="cmp-open-camera-button"
                  disabled={pendingPhotos.length >= 5 || createMutation.isPending}
                  onClick={() => void openViolationCamera()}
                  size="lg"
                  type="button"
                >
                  {pendingPhotos.length ? <CameraIcon aria-hidden="true" size={20} /> : <FileImage aria-hidden="true" size={20} />}
                  {pendingPhotos.length ? "CAPTURE ANOTHER PHOTO" : "OPEN CAMERA"}
                </Button>
                {!nativeCamera
                  ? <p className="cmp-evidence-browser-note">
                      Native camera capture is available in the CMP Android/iOS app. This browser fallback lets you choose or capture an image.
                    </p>
                  : null}
                <input
                  accept="image/jpeg,image/png,image/webp"
                  capture="environment"
                  hidden
                  multiple
                  onChange={(event) => void chooseViolationPhotos(event)}
                  ref={browserFileInput}
                  type="file"
                />
                {permissionHelp
                  ? <div className="cmp-camera-permission-help" role="alert">
                      <strong>Camera permission is turned off.</strong>
                      <p>Android: open Settings → Apps → Community Maintenance Portal → Permissions → Camera, then choose Allow.</p>
                      <p>iPhone/iPad: open Settings → Privacy &amp; Security → Camera and enable Community Maintenance Portal.</p>
                      <p>Return here and tap OPEN CAMERA again.</p>
                    </div>
                  : null}
                {pendingPhotos.length
                  ? <section className="cmp-pending-evidence">
                      <h3>Evidence previews · {pendingPhotos.length}</h3>
                      <div className="cmp-pending-evidence-grid">
                        {pendingPhotos.map((photo) => (
                          <article className="cmp-pending-evidence-photo" key={photo.id}>
                            <img alt="Violation evidence preview" src={photo.previewUrl} />
                            <span>Violation evidence</span>
                            <div>
                              <Button
                                disabled={createMutation.isPending}
                                onClick={() => void openViolationCamera(photo.id)}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <RotateCcw size={14} /> Retake
                              </Button>
                              <Button
                                aria-label="Remove evidence photo"
                                disabled={createMutation.isPending}
                                onClick={() => removeViolationPhoto(photo)}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                <Trash2 size={14} /> Remove
                              </Button>
                            </div>
                          </article>
                        ))}
                      </div>
                    </section>
                  : null}
              </div>
            </div>
            <div className="cmp-form-actions">
              <Button disabled={createMutation.isPending || optionsQuery.isPending || pendingPhotos.length === 0} type="submit">
                {createMutation.isPending ? "Submitting report..." : "Submit report"}
              </Button>
              <Link className="cmp-back-link" to="/violations/reported">View my reports</Link>
            </div>
          </form>
        </CardContent>
      </Card>
    </>
  );
}

export function FieldWorkerViolationListPage() {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["field-worker-violations", page],
    queryFn: () => apiGet<{ data: ViolationListResult }>(`/staff/violations?page=${page}&pageSize=25`).then((result) => result.data)
  });
  return (
    <>
      <PageHeading
        action={<Link className="cmp-back-link" to="/violations/report"><Plus size={15} /> Report a violation</Link>}
        description="Review the status and details of the violation reports you submitted."
        eyebrow="FIELD OPERATIONS"
        title="My violation reports"
      />
      <ErrorNotice error={query.error} />
      <Card className="cmp-complaint-table-card">
        <CardHeader><div><CardTitle>Submitted reports</CardTitle><CardDescription>{query.data?.pagination.total ?? 0} reports</CardDescription></div></CardHeader>
        <CardContent className="flush">
          <ViolationTable violations={query.data?.violations ?? []} audience="FIELD_WORKER" loading={query.isPending} />
          <div className="cmp-feature-pagination">
            <span>Page {query.data?.pagination.page ?? 1} of {query.data?.pagination.totalPages || 1}</span>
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

export function ClientViolationListPage() {
  const [page, setPage] = useState(1);
  const query = useQuery({
    queryKey: ["client-violations", page],
    queryFn: () => apiGet<{ data: ViolationListResult }>(`/client/violations?page=${page}&pageSize=25`).then((result) => result.data)
  });
  return (
    <>
      <PageHeading description="Review notices, warnings, and corrective action deadlines for your properties." eyebrow="YOUR COMMUNITY" title="Violation notices" />
      <ErrorNotice error={query.error} />
      <Card className="cmp-complaint-table-card">
        <CardHeader><div><CardTitle>Your premises notices</CardTitle><CardDescription>{query.data?.pagination.total ?? 0} notices</CardDescription></div></CardHeader>
        <CardContent className="flush">
          <ViolationTable violations={query.data?.violations ?? []} audience="CLIENT" loading={query.isPending} />
          <div className="cmp-feature-pagination">
            <span>Page {query.data?.pagination.page ?? 1} of {query.data?.pagination.totalPages || 1}</span>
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

function ViolationTable({
  violations,
  audience,
  loading
}: {
  violations: ViolationListItem[];
  audience: "ADMIN" | "CLIENT" | "FIELD_WORKER";
  loading: boolean;
}) {
  return (
    <div className="cmp-table-wrap">
      <table className="cmp-table cmp-feature-table">
        <thead>
          <tr>
            <th>NOTICE</th>
            {audience === "ADMIN" ? <th>CLIENT</th> : null}
            <th>PROPERTY</th><th>CATEGORY</th><th>STATUS</th><th>DEADLINE</th>
          </tr>
        </thead>
        <tbody>
          {violations.map((violation) => (
            <tr key={violation.id}>
              <td><Link className="cmp-feature-complaint-link" to={`/violations/${violation.id}`}><strong>{violation.title}</strong><span>{audience === "FIELD_WORKER" ? "Reported" : "Issued"} {violation.issuedAt ? dateTime(violation.issuedAt) : dateTime(violation.createdAt)}</span></Link></td>
              {audience === "ADMIN" ? <td>{violation.clientProperty.clientProfile.user.displayName}</td> : null}
              <td>{violation.clientProperty.property.name}<small>{violation.clientProperty.property.code}</small></td>
              <td>{violation.categorySnapshot}</td>
              <td><Badge variant={violationStatusVariant(violation.status)}>{label(violation.status)}</Badge></td>
              <td>{violation.dueAt ? dateTime(violation.dueAt) : "—"}</td>
            </tr>
          ))}
          {!loading && violations.length === 0
            ? <tr><td className="cmp-empty-cell" colSpan={audience === "ADMIN" ? 6 : 5}>No violation notices found.</td></tr>
            : null}
        </tbody>
      </table>
    </div>
  );
}

export function ViolationDetailPage({
  audience,
  canApproveFine = false
}: {
  audience: "ADMIN" | "CLIENT" | "FIELD_WORKER";
  canApproveFine?: boolean;
}) {
  const { violationId = "" } = useParams();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [publicNote, setPublicNote] = useState("");
  const [adminRemark, setAdminRemark] = useState("");
  const [clientResponse, setClientResponse] = useState("");
  const [deadline, setDeadline] = useState("");
  const [warningTitle, setWarningTitle] = useState("");
  const [warningText, setWarningText] = useState("");
  const [fineAmount, setFineAmount] = useState("");
  const [fineReason, setFineReason] = useState("");
  const [appealReason, setAppealReason] = useState("");
  const basePath = audience === "ADMIN" ? "/admin" : audience === "CLIENT" ? "/client" : "/staff";
  const query = useQuery({
    queryKey: ["violation", audience, violationId],
    queryFn: () => apiGet<{ data: ViolationDetail }>(`${basePath}/violations/${violationId}`).then((result) => result.data),
    enabled: Boolean(violationId)
  });
  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["violation", audience, violationId] }),
      queryClient.invalidateQueries({ queryKey: [`${audience.toLowerCase()}-violations`] })
    ]);
  };
  const statusMutation = useMutation({
    mutationFn: (input: { status: ViolationStatus; note?: string; dueAt?: string }) =>
      apiPatch(`/admin/violations/${violationId}/status`, input),
    onSuccess: async () => {
      setPublicNote("");
      setDeadline("");
      toast({ tone: "success", title: "Violation status updated" });
      await invalidate();
    }
  });
  const remarkMutation = useMutation({
    mutationFn: (note: string) => apiPost(`/admin/violations/${violationId}/remarks`, { note }),
    onSuccess: async () => { setAdminRemark(""); toast({ tone: "success", title: "Administrative remark added" }); await invalidate(); }
  });
  const warningMutation = useMutation({
    mutationFn: (input: { title: string; noticeText: string; dueAt?: string }) =>
      apiPost(`/admin/violations/${violationId}/warnings`, input),
    onSuccess: async () => {
      setWarningTitle("");
      setWarningText("");
      toast({ tone: "success", title: "Formal warning issued" });
      await invalidate();
    }
  });
  const fineMutation = useMutation({
    mutationFn: (input: { amount: number; currency: string; reason: string; dueAt?: string }) =>
      apiPost(`/admin/violations/${violationId}/fines`, input),
    onSuccess: async () => {
      setFineAmount("");
      setFineReason("");
      toast({ tone: "success", title: "Fine proposal submitted for approval" });
      await invalidate();
    }
  });
  const fineDecisionMutation = useMutation({
    mutationFn: (input: { fineId: string; decision: "APPROVE" | "REJECT"; rejectionReason?: string }) =>
      apiPatch(`/admin/violations/${violationId}/fines/${input.fineId}`, {
        decision: input.decision,
        ...(input.rejectionReason ? { rejectionReason: input.rejectionReason } : {})
      }),
    onSuccess: async () => {
      toast({ tone: "success", title: "Fine decision recorded" });
      await invalidate();
    }
  });
  const fineInvoiceMutation = useMutation({
    mutationFn: (fineId: string) =>
      apiPost<{ data: { id: string } }>(`/admin/violations/${violationId}/fines/${fineId}/invoice`, {}),
    onSuccess: async () => {
      toast({ tone: "success", title: "Fine invoice generated" });
      await invalidate();
    }
  });
  const acknowledgeMutation = useMutation({
    mutationFn: (warningId: string) =>
      apiPost(`/client/violations/${violationId}/warnings/${warningId}/acknowledge`, {}),
    onSuccess: async () => {
      toast({ tone: "success", title: "Warning acknowledged" });
      await invalidate();
    }
  });
  const appealMutation = useMutation({
    mutationFn: (reason: string) =>
      apiPost(`/client/violations/${violationId}/appeals`, { reason }),
    onSuccess: async () => {
      setAppealReason("");
      toast({ tone: "success", title: "Appeal submitted" });
      await invalidate();
    }
  });
  const appealReviewMutation = useMutation({
    mutationFn: (input: { appealId: string; status: "UNDER_REVIEW" | "ACCEPTED" | "REJECTED"; reviewNote: string }) =>
      apiPatch(`/admin/violations/${violationId}/appeals/${input.appealId}`, {
        status: input.status,
        reviewNote: input.reviewNote
      }),
    onSuccess: async () => {
      toast({ tone: "success", title: "Appeal review updated" });
      await invalidate();
    }
  });
  const respondMutation = useMutation({
    mutationFn: (response: string) => apiPost(`/client/violations/${violationId}/respond`, { response }),
    onSuccess: async () => { setClientResponse(""); toast({ tone: "success", title: "Response submitted" }); await invalidate(); }
  });

  if (query.isPending) return <div className="cmp-feature-loading">Loading violation notice…</div>;
  const violation = query.data;
  if (!violation || query.error) {
    return <><Link className="cmp-back-link" to={audience === "FIELD_WORKER" ? "/violations/reported" : "/violations"}><ArrowLeft size={14} /> Back to violations</Link><ErrorNotice error={query.error ?? new Error("Violation notice not found.")} /></>;
  }
  const statusActions: Record<ViolationStatus, ViolationStatus[]> = {
    REPORTED: ["UNDER_REVIEW"],
    UNDER_REVIEW: ["WARNING_ISSUED", "ACTION_REQUIRED", "RESOLVED"],
    WARNING_ISSUED: ["ACTION_REQUIRED", "RESOLVED"],
    ACTION_REQUIRED: ["RESOLVED"],
    RESOLVED: ["ACTION_REQUIRED", "CLOSED"],
    CLOSED: []
  };
  const mutationErrors = [
    statusMutation.error,
    remarkMutation.error,
    respondMutation.error,
    warningMutation.error,
    fineMutation.error,
    fineDecisionMutation.error,
    fineInvoiceMutation.error,
    acknowledgeMutation.error,
    appealMutation.error,
    appealReviewMutation.error
  ].filter(Boolean);

  function updateStatus(status: ViolationStatus) {
    if (status === "CLOSED" && !window.confirm("Close this violation notice? This action records the case as complete.")) {
      return;
    }
    statusMutation.mutate({
      status,
      ...(publicNote.trim() ? { note: publicNote.trim() } : {}),
      ...(deadline ? { dueAt: new Date(deadline).toISOString() } : {})
    });
  }

  return (
    <>
      <div className="cmp-detail-back-row"><Link className="cmp-back-link" to={audience === "FIELD_WORKER" ? "/violations/reported" : "/violations"}><ArrowLeft size={14} /> Back to violations</Link><Badge variant={violationStatusVariant(violation.status)}>{label(violation.status)}</Badge></div>
      <PageHeading
        description={`${violation.categorySnapshot} · ${violation.clientProperty.property.name} (${violation.clientProperty.property.code})`}
        eyebrow={audience === "ADMIN" ? "VIOLATION REVIEW" : audience === "CLIENT" ? "PREMISES NOTICE" : "YOUR VIOLATION REPORT"}
        title={violation.title}
      />
      {mutationErrors.map((error, index) => <ErrorNotice error={error} key={index} />)}
      <div className="cmp-management-detail-grid">
        <div className="cmp-management-main">
          <Card>
            <CardHeader><div><CardTitle>Notice details</CardTitle><CardDescription>Registered {dateTime(violation.createdAt)}</CardDescription></div></CardHeader>
            <CardContent className="cmp-detail-content">
              <p className="cmp-detail-description">{violation.description}</p>
              <div className="cmp-detail-facts">
                <div><span>Client</span><strong>{violation.clientProperty.clientProfile.user.displayName}</strong></div>
                <div><span>Property</span><strong>{violation.clientProperty.property.name}</strong></div>
                <div><span>Category</span><strong>{violation.categorySnapshot}</strong></div>
                <div><span>Location</span><strong>{violation.locationDescription}</strong></div>
                <div><span>Occurred</span><strong>{dateTime(violation.occurredAt)}</strong></div>
                {violation.reporterRemarks ? <div><span>Reporter remarks</span><strong>{violation.reporterRemarks}</strong></div> : null}
                <div><span>Warning issued</span><strong>{violation.issuedAt ? dateTime(violation.issuedAt) : "Not issued"}</strong></div>
                <div><span>Corrective deadline</span><strong>{violation.dueAt ? dateTime(violation.dueAt) : "Not set"}</strong></div>
                <div><span>Response</span><strong>{violation.allowClientResponse ? "Client response enabled" : "No response requested"}</strong></div>
              </div>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Formal warning</CardTitle><CardDescription>Issue a distinct, client-visible warning record.</CardDescription></div></CardHeader>
            <CardContent className="cmp-action-stack">
              <label>
                Warning title
                <input className="cmp-form-control" maxLength={180} minLength={3} onChange={(event) => setWarningTitle(event.target.value)} value={warningTitle} />
              </label>
              <label>
                Warning notice
                <textarea className="cmp-form-control cmp-form-textarea" maxLength={10_000} minLength={10} onChange={(event) => setWarningText(event.target.value)} rows={4} value={warningText} />
              </label>
              <label>
                Compliance deadline
                <input className="cmp-form-control" min={new Date(Date.now() + 60_000).toISOString().slice(0, 16)} onChange={(event) => setDeadline(event.target.value)} type="datetime-local" value={deadline} />
              </label>
              <Button
                disabled={warningMutation.isPending || warningTitle.trim().length < 3 || warningText.trim().length < 10}
                onClick={() => warningMutation.mutate({
                  title: warningTitle.trim(),
                  noticeText: warningText.trim(),
                  ...(deadline ? { dueAt: new Date(deadline).toISOString() } : {})
                })}
                size="sm"
                type="button"
              >
                Issue warning
              </Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Propose fine</CardTitle><CardDescription>Creates a pending approval record; fines are not invoiced in this phase.</CardDescription></div></CardHeader>
            <CardContent className="cmp-action-stack">
              <label>
                Fine amount (PKR)
                <input className="cmp-form-control" min="0.01" step="0.01" onChange={(event) => setFineAmount(event.target.value)} type="number" value={fineAmount} />
              </label>
              <label>
                Reason
                <textarea className="cmp-form-control cmp-form-textarea" maxLength={10_000} minLength={10} onChange={(event) => setFineReason(event.target.value)} rows={4} value={fineReason} />
              </label>
              <Button
                disabled={fineMutation.isPending || !fineAmount || Number(fineAmount) <= 0 || fineReason.trim().length < 10}
                onClick={() => fineMutation.mutate({
                  amount: Number(fineAmount),
                  currency: "PKR",
                  reason: fineReason.trim(),
                  ...(deadline ? { dueAt: new Date(deadline).toISOString() } : {})
                })}
                size="sm"
                type="button"
              >
                Submit for approval
              </Button>
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Evidence photographs</CardTitle><CardDescription>Access is restricted to authorized organization staff, the reporting worker, and the affected client.</CardDescription></div></CardHeader>
            <CardContent>
              {violation.attachments.length
                ? <div className="cmp-attachment-grid">
                    {violation.attachments.map((attachment) => (
                      <a className="cmp-attachment-card" href={violationImageUrl(violation.id, attachment.id)} key={attachment.id} rel="noreferrer" target="_blank">
                        <img alt={attachment.originalName} crossOrigin="use-credentials" loading="lazy" src={violationImageUrl(violation.id, attachment.id)} />
                        <span>{attachment.originalName}</span>
                      </a>
                    ))}
                  </div>
                : <p className="cmp-empty-note">No evidence photographs attached.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Warnings and fines</CardTitle><CardDescription>Formal notices and approval-controlled financial penalties.</CardDescription></div></CardHeader>
            <CardContent>
              {violation.warnings.length
                ? <div className="cmp-action-stack">
                    {violation.warnings.map((warning) => (
                      <div className="cmp-management-account" key={warning.id}>
                        <strong>{warning.title}</strong>
                        <p>{warning.noticeText}</p>
                        <small>{warning.status} · {warning.dueAt ? dateTime(warning.dueAt) : "No deadline"} · {dateTime(warning.createdAt)}</small>
                        {audience === "CLIENT" && warning.status === "ACTIVE"
                          ? <Button disabled={acknowledgeMutation.isPending} onClick={() => acknowledgeMutation.mutate(warning.id)} size="sm" type="button">Acknowledge warning</Button>
                          : null}
                      </div>
                    ))}
                  </div>
                : <p className="cmp-empty-note">No formal warnings issued.</p>}
              {violation.fines.length
                ? <div className="cmp-action-stack">
                    {violation.fines.map((fine) => (
                      <div className="cmp-management-account" key={fine.id}>
                        <strong>{fine.currency} {Number(fine.amount).toFixed(2)} · {label(fine.status)}</strong>
                        <p>{fine.reason}</p>
                        {fine.rejectionReason ? <small>Rejected: {fine.rejectionReason}</small> : null}
                        {audience === "ADMIN" && canApproveFine && fine.status === "PENDING_APPROVAL"
                          ? <div className="cmp-evidence-upload-actions">
                              <Button disabled={fineDecisionMutation.isPending} onClick={() => fineDecisionMutation.mutate({ fineId: fine.id, decision: "APPROVE" })} size="sm" type="button">Approve fine</Button>
                              <Button
                                disabled={fineDecisionMutation.isPending}
                                onClick={() => {
                                  const reason = window.prompt("Enter the reason for rejecting this fine:");
                                  if (reason?.trim()) fineDecisionMutation.mutate({ fineId: fine.id, decision: "REJECT", rejectionReason: reason.trim() });
                                }}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                Reject
                              </Button>
                            </div>
                          : null}
                        {audience === "ADMIN" && fine.status === "APPROVED"
                            ? fine.invoice
                              ? <div className="cmp-evidence-upload-actions">
                                  <Link className="cmp-back-link" to="/billing">{fine.invoice.invoiceNumber} · {label(fine.invoice.status)}</Link>
                                </div>
                              : <Button
                                  disabled={fineInvoiceMutation.isPending}
                                  onClick={() => fineInvoiceMutation.mutate(fine.id)}
                                  size="sm"
                                  type="button"
                                >
                                  Generate fine invoice
                                </Button>
                            : null}
                      </div>
                    ))}
                  </div>
                : <p className="cmp-empty-note">No fine proposed.</p>}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Appeals</CardTitle><CardDescription>Client submissions and administrative decisions.</CardDescription></div></CardHeader>
            <CardContent>
              {violation.appeals.length
                ? <div className="cmp-action-stack">
                    {violation.appeals.map((appeal) => (
                      <div className="cmp-management-account" key={appeal.id}>
                        <strong>{label(appeal.status)}</strong>
                        <p>{appeal.reason}</p>
                        {appeal.reviewNote ? <small>Review: {appeal.reviewNote}</small> : null}
                        <small>Submitted {dateTime(appeal.submittedAt)}{appeal.decidedAt ? ` · Decided ${dateTime(appeal.decidedAt)}` : ""}</small>
                        {audience === "ADMIN" && (appeal.status === "SUBMITTED" || appeal.status === "UNDER_REVIEW")
                          ? <div className="cmp-evidence-upload-actions">
                              <Button
                                disabled={appealReviewMutation.isPending}
                                onClick={() => appealReviewMutation.mutate({ appealId: appeal.id, status: "UNDER_REVIEW", reviewNote: "Appeal is under administrative review." })}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                Mark under review
                              </Button>
                              <Button
                                disabled={appealReviewMutation.isPending}
                                onClick={() => {
                                  const note = window.prompt("Enter the decision note accepting this appeal:");
                                  if (note?.trim()) appealReviewMutation.mutate({ appealId: appeal.id, status: "ACCEPTED", reviewNote: note.trim() });
                                }}
                                size="sm"
                                type="button"
                              >
                                Accept
                              </Button>
                              <Button
                                disabled={appealReviewMutation.isPending}
                                onClick={() => {
                                  const note = window.prompt("Enter the reason for rejecting this appeal:");
                                  if (note?.trim()) appealReviewMutation.mutate({ appealId: appeal.id, status: "REJECTED", reviewNote: note.trim() });
                                }}
                                size="sm"
                                type="button"
                                variant="outline"
                              >
                                Reject
                              </Button>
                            </div>
                          : null}
                      </div>
                    ))}
                  </div>
                : <p className="cmp-empty-note">No appeals submitted.</p>}
              {audience === "CLIENT" && violation.status !== "CLOSED"
                ? !violation.appeals.some((appeal) => appeal.status === "SUBMITTED" || appeal.status === "UNDER_REVIEW")
                  ? <form className="cmp-feature-form" onSubmit={(event) => { event.preventDefault(); appealMutation.mutate(appealReason.trim()); }}>
                      <label>
                        Appeal reason
                        <textarea className="cmp-form-control cmp-form-textarea" maxLength={10_000} minLength={10} onChange={(event) => setAppealReason(event.target.value)} placeholder="Explain why this notice should be reviewed." required rows={4} value={appealReason} />
                      </label>
                      <Button disabled={appealMutation.isPending || appealReason.trim().length < 10} size="sm" type="submit">Submit appeal</Button>
                    </form>
                  : null
                : null}
            </CardContent>
          </Card>
          <Card>
            <CardHeader><div><CardTitle>Notice history</CardTitle><CardDescription>Status changes and client-visible activity.</CardDescription></div></CardHeader>
            <CardContent>
              <ol className="cmp-timeline">
                {violation.history.map((item) => (
                  <li className="cmp-timeline-item" key={item.id}>
                    <span className="cmp-timeline-marker"><ShieldCheck size={12} /></span>
                    <div className="cmp-timeline-copy">
                      <strong>{label(item.eventType)}</strong>
                      <p>{item.note || (item.toStatus ? `Status updated to ${label(item.toStatus)}.` : "Notice activity recorded.")}</p>
                      <time dateTime={item.createdAt}>{dateTime(item.createdAt)} · {item.actor.displayName}</time>
                      {audience === "ADMIN" && item.visibleToClient === false ? <Badge variant="outline">Internal</Badge> : null}
                    </div>
                  </li>
                ))}
                {violation.history.length === 0 ? <p className="cmp-empty-note">No notice history available.</p> : null}
              </ol>
            </CardContent>
          </Card>
        </div>
        <aside className="cmp-management-side">
          {audience === "ADMIN"
            ? <>
                <Card>
                  <CardHeader><div><CardTitle>Manage notice</CardTitle><CardDescription>Issue a warning, set corrective actions, or close the case.</CardDescription></div></CardHeader>
                  <CardContent className="cmp-action-stack">
                    <label>
                      Public update or warning details
                      <textarea className="cmp-form-control cmp-form-textarea" maxLength={2000} onChange={(event) => setPublicNote(event.target.value)} placeholder="Optional note visible to the client" rows={3} value={publicNote} />
                    </label>
                    <label>
                      Corrective deadline
                      <input className="cmp-form-control" min={new Date(Date.now() + 60_000).toISOString().slice(0, 16)} onChange={(event) => setDeadline(event.target.value)} type="datetime-local" value={deadline} />
                    </label>
                    {statusActions[violation.status].map((nextStatus) => (
                      <Button disabled={statusMutation.isPending} key={nextStatus} onClick={() => updateStatus(nextStatus)} variant={nextStatus === "CLOSED" ? "secondary" : "outline"}>
                        {statusMutation.isPending ? "Updating..." : label(nextStatus)}
                      </Button>
                    ))}
                  </CardContent>
                </Card>
                <Card>
                  <CardHeader><div><CardTitle>Administrative remarks</CardTitle><CardDescription>Only administrators can view these notes.</CardDescription></div></CardHeader>
                  <CardContent>
                    <form className="cmp-feature-form" onSubmit={(event) => { event.preventDefault(); remarkMutation.mutate(adminRemark.trim()); }}>
                      <textarea className="cmp-form-control cmp-form-textarea" maxLength={4000} minLength={2} onChange={(event) => setAdminRemark(event.target.value)} placeholder="Record internal review notes" required rows={4} value={adminRemark} />
                      <Button disabled={remarkMutation.isPending || adminRemark.trim().length < 2} size="sm" type="submit">{remarkMutation.isPending ? "Saving..." : "Add internal remark"}</Button>
                    </form>
                  </CardContent>
                </Card>
              </>
            : audience === "CLIENT" && violation.allowClientResponse && violation.status !== "CLOSED"
              ? <Card>
                  <CardHeader><div><CardTitle>Respond to this notice</CardTitle><CardDescription>Your response will be visible to the community administrator.</CardDescription></div></CardHeader>
                  <CardContent>
                    <form className="cmp-feature-form" onSubmit={(event) => { event.preventDefault(); respondMutation.mutate(clientResponse.trim()); }}>
                      <textarea className="cmp-form-control cmp-form-textarea" maxLength={4000} minLength={2} onChange={(event) => setClientResponse(event.target.value)} placeholder="Share relevant information or corrective action taken." required rows={5} value={clientResponse} />
                      <Button disabled={respondMutation.isPending || clientResponse.trim().length < 2} type="submit"><Send size={14} /> {respondMutation.isPending ? "Sending..." : "Submit response"}</Button>
                    </form>
                  </CardContent>
                </Card>
              : audience === "FIELD_WORKER"
                ? <Card><CardHeader><div><CardTitle>Report status</CardTitle><CardDescription>Administrative review updates appear in the report history.</CardDescription></div></CardHeader><CardContent className="cmp-management-account">Your report is currently {label(violation.status).toLowerCase()}.</CardContent></Card>
                : <Card><CardContent className="cmp-management-account">{violation.status === "CLOSED" ? "This notice is closed." : "A response is not enabled for this notice."}</CardContent></Card>}
        </aside>
      </div>
    </>
  );
}
