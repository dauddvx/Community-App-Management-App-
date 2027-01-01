import { Camera, CameraDirection, CameraResultType, CameraSource } from "@capacitor/camera";
import { Capacitor as CapacitorRuntime } from "@capacitor/core";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Camera as CameraIcon, RotateCcw, Trash2, Upload } from "lucide-react";
import { useEffect, useRef, useState, type ChangeEvent } from "react";
import { Badge } from "../../components/ui/badge.js";
import { Button } from "../../components/ui/button.js";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "../../components/ui/card.js";
import { dateTime } from "../../components/feature-page.js";
import { useToast } from "../../components/ui/toast.js";
import { apiBaseUrl, apiUpload } from "../../services/cmp-api.js";

type EvidenceKind = "BEFORE_MAINTENANCE" | "AFTER_MAINTENANCE";

interface EvidenceAttachment {
  id: string;
  taskAssignmentId: string | null;
  originalName: string;
  contentType: string;
  kind: string;
  sizeBytes: number;
  createdAt: string;
}

interface PendingPhoto {
  id: string;
  kind: EvidenceKind;
  file: File;
  previewUrl: string;
}

interface MaintenanceEvidencePanelProps {
  complaintId: string;
  reference: string;
  title: string;
  clientName: string;
  propertyName: string;
  propertyCode: string;
  description: string;
  categoryName: string;
  complaintStatus: string;
  taskId: string | null;
  taskStatus: string | null;
  assignedAt: string | null;
  isWorker: boolean;
  evidencePolicy: {
    requireBeforeMaintenancePhoto: boolean;
    requireAfterMaintenancePhoto: boolean;
  } | null;
  attachments: EvidenceAttachment[];
}

const imageGroups: Array<{ title: string; kinds: string[] }> = [
  { title: "Before maintenance", kinds: ["BEFORE_MAINTENANCE"] },
  { title: "After maintenance", kinds: ["AFTER_MAINTENANCE", "RESOLUTION"] },
  { title: "Complaint evidence", kinds: ["SUBMISSION", "COMPLAINT_EVIDENCE"] },
  { title: "Additional evidence", kinds: ["ADDITIONAL_EVIDENCE"] }
];

async function optimizeImage(file: File): Promise<File> {
  const bitmap = await createImageBitmap(file);
  try {
    const scale = Math.min(1, 1600 / bitmap.width, 1600 / bitmap.height);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(bitmap.width * scale));
    canvas.height = Math.max(1, Math.round(bitmap.height * scale));
    const context = canvas.getContext("2d");
    if (!context) throw new Error("This browser cannot prepare the selected image for upload.");
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob>((resolve, reject) => {
      canvas.toBlob((result) => {
        if (result) resolve(result);
        else reject(new Error("The image could not be optimized. Please try another photo."));
      }, "image/jpeg", 0.82);
    });
    return new File([blob], `maintenance-${Date.now()}.jpg`, {
      type: "image/jpeg",
      lastModified: Date.now()
    });
  } finally {
    bitmap.close();
  }
}

function isCameraCancellation(error: unknown): boolean {
  return error instanceof Error && /cancel/i.test(error.message);
}

function attachmentLabel(kind: string): string {
  return kind.replaceAll("_", " ").toLowerCase().replace(/\b\w/g, (letter) => letter.toUpperCase());
}

export function MaintenanceEvidencePanel({
  complaintId,
  reference,
  title,
  clientName,
  propertyName,
  propertyCode,
  description,
  categoryName,
  complaintStatus,
  taskId,
  taskStatus,
  assignedAt,
  isWorker,
  evidencePolicy,
  attachments
}: MaintenanceEvidencePanelProps) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const nativeCamera = CapacitorRuntime.isNativePlatform();
  const [activeKind, setActiveKind] = useState<EvidenceKind>("BEFORE_MAINTENANCE");
  const [pendingPhotos, setPendingPhotos] = useState<PendingPhoto[]>([]);
  const [browserCategory, setBrowserCategory] = useState<EvidenceKind>("BEFORE_MAINTENANCE");
  const [retakeId, setRetakeId] = useState<string | null>(null);
  const [permissionHelp, setPermissionHelp] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const previewUrls = useRef(new Set<string>());

  useEffect(() => () => {
    for (const url of previewUrls.current) URL.revokeObjectURL(url);
    previewUrls.current.clear();
  }, []);

  const uploadMutation = useMutation({
    mutationFn: async ({ kind, photos }: { kind: EvidenceKind; photos: PendingPhoto[] }) => {
      const form = new FormData();
      form.set("kind", kind);
      for (const photo of photos) form.append("images", photo.file, photo.file.name);
      return apiUpload<{ data: EvidenceAttachment[] }>(`/staff/tasks/${taskId}/attachments`, form);
    },
    onSuccess: async (_result, { photos }) => {
      const uploadedIds = new Set(photos.map(({ id }) => id));
      for (const photo of photos) {
        URL.revokeObjectURL(photo.previewUrl);
        previewUrls.current.delete(photo.previewUrl);
      }
      setPendingPhotos((current) => current.filter((photo) => !uploadedIds.has(photo.id)));
      toast({ tone: "success", title: "Maintenance photos uploaded" });
      await queryClient.invalidateQueries({ queryKey: ["complaint"] });
    },
    onError: (error) => {
      toast({
        tone: "error",
        title: "Photo upload failed",
        detail: error instanceof Error ? error.message : "Check your connection and retry."
      });
    }
  });

  async function queuePhoto(file: File, kind: EvidenceKind, replaceId?: string) {
    const optimized = await optimizeImage(file);
    const previewUrl = URL.createObjectURL(optimized);
    previewUrls.current.add(previewUrl);
    const photo = {
      id: crypto.randomUUID(),
      kind,
      file: optimized,
      previewUrl
    };
    setPendingPhotos((current) => {
      if (!replaceId) return [...current, photo];
      const old = current.find(({ id }) => id === replaceId);
      if (old) {
        URL.revokeObjectURL(old.previewUrl);
        previewUrls.current.delete(old.previewUrl);
      }
      return current.map((item) => item.id === replaceId ? photo : item);
    });
  }

  async function openCamera(kind: EvidenceKind, replaceId?: string) {
    setActiveKind(kind);
    if (!nativeCamera) {
      setBrowserCategory(kind);
      setRetakeId(replaceId ?? null);
      fileInput.current?.click();
      return;
    }

    try {
      let permission = await Camera.checkPermissions();
      if (permission.camera !== "granted") {
        permission = await Camera.requestPermissions({ permissions: ["camera"] });
      }
      if (permission.camera !== "granted") {
        setPermissionHelp(true);
        return;
      }
      setPermissionHelp(false);
      const photo = await Camera.getPhoto({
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
      if (!photo.webPath) throw new Error("The camera did not return an image. Please try again.");
      const response = await fetch(photo.webPath);
      if (!response.ok) throw new Error("The captured photo could not be read by the app.");
      const image = await response.blob();
      const file = new File([image], `camera-${Date.now()}.jpg`, {
        type: image.type || "image/jpeg",
        lastModified: Date.now()
      });
      await queuePhoto(file, kind, replaceId);
    } catch (error) {
      if (isCameraCancellation(error)) return;
      toast({
        tone: "error",
        title: "Camera unavailable",
        detail: error instanceof Error ? error.message : "Check camera permissions and try again."
      });
    }
  }

  async function chooseBrowserPhotos(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    try {
      if (retakeId && files[0]) {
        await queuePhoto(files[0], browserCategory, retakeId);
      } else {
        for (const file of files.slice(0, 5)) await queuePhoto(file, browserCategory);
      }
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

  function removePhoto(photo: PendingPhoto) {
    URL.revokeObjectURL(photo.previewUrl);
    previewUrls.current.delete(photo.previewUrl);
    setPendingPhotos((current) => current.filter(({ id }) => id !== photo.id));
  }

  const canUpload = Boolean(
    isWorker &&
    taskId &&
    taskStatus === "IN_PROGRESS" &&
    complaintStatus === "IN_PROGRESS"
  );
  const beforePhotos = pendingPhotos.filter(({ kind }) => kind === "BEFORE_MAINTENANCE");
  const afterPhotos = pendingPhotos.filter(({ kind }) => kind === "AFTER_MAINTENANCE");
  const beforeAttachments = attachments.filter((attachment) => attachment.kind === "BEFORE_MAINTENANCE");
  const afterAttachments = attachments.filter((attachment) =>
    attachment.kind === "AFTER_MAINTENANCE" || attachment.kind === "RESOLUTION"
  );

  function renderAttachment(attachment: EvidenceAttachment) {
    return (
      <a
        className="cmp-attachment-card"
        href={`${apiBaseUrl}/complaints/${complaintId}/attachments/${attachment.id}`}
        key={attachment.id}
        rel="noreferrer"
        target="_blank"
      >
        <img
          alt={attachment.originalName}
          crossOrigin="use-credentials"
          loading="lazy"
          src={`${apiBaseUrl}/complaints/${complaintId}/attachments/${attachment.id}`}
        />
        <span>{attachment.originalName} · {dateTime(attachment.createdAt)}</span>
      </a>
    );
  }

  return (
    <Card className="cmp-maintenance-evidence-card">
      <CardHeader>
        <div>
          <CardTitle><CameraIcon aria-hidden="true" size={17} /> Maintenance evidence / photos</CardTitle>
          <CardDescription>Private, complaint-specific photos and task completion evidence.</CardDescription>
        </div>
        <Badge variant={complaintStatus === "RESOLVED" || complaintStatus === "VERIFIED" ? "success" : "primary"}>
          {attachmentLabel(complaintStatus)}
        </Badge>
      </CardHeader>
      <CardContent className="cmp-maintenance-evidence-content">
        <dl className="cmp-evidence-task-facts">
          <div><dt>Complaint ID</dt><dd>{reference}</dd></div>
          <div><dt>Task ID</dt><dd>{taskId ?? "Not assigned"}</dd></div>
          <div><dt>Complaint</dt><dd>{title}</dd></div>
          <div><dt>Client</dt><dd>{clientName}</dd></div>
          <div><dt>Property / unit</dt><dd>{propertyName} · {propertyCode}</dd></div>
          <div><dt>Category</dt><dd>{categoryName}</dd></div>
          <div><dt>Task status</dt><dd>{taskStatus ? attachmentLabel(taskStatus) : "Not assigned"}</dd></div>
          <div><dt>Assigned</dt><dd>{assignedAt ? dateTime(assignedAt) : "Not assigned"}</dd></div>
          <div className="cmp-evidence-task-description"><dt>Description</dt><dd>{description}</dd></div>
        </dl>

        {beforeAttachments.length || afterAttachments.length
          ? <section className="cmp-evidence-comparison" aria-label="Before-and-after comparison">
              <div>
                <h3>Before maintenance</h3>
                <div className="cmp-evidence-gallery">
                  {beforeAttachments.map(renderAttachment)}
                </div>
                {beforeAttachments.length === 0 ? <p className="cmp-empty-note">No before photos.</p> : null}
              </div>
              <div>
                <h3>After maintenance</h3>
                <div className="cmp-evidence-gallery">
                  {afterAttachments.map(renderAttachment)}
                </div>
                {afterAttachments.length === 0 ? <p className="cmp-empty-note">No after photos.</p> : null}
              </div>
            </section>
          : null}
        {imageGroups.filter((group) =>
          group.title !== "Before maintenance" && group.title !== "After maintenance"
        ).map((group) => {
          const groupAttachments = attachments.filter((attachment) => group.kinds.includes(attachment.kind));
          if (groupAttachments.length === 0) return null;
          return (
            <section className="cmp-evidence-gallery-group" key={group.title}>
              <h3>{group.title}</h3>
              <div className="cmp-evidence-gallery">
                {groupAttachments.map(renderAttachment)}
              </div>
            </section>
          );
        })}
        {attachments.length === 0
          ? <p className="cmp-empty-note">No maintenance photos have been uploaded for this complaint.</p>
          : null}

        {canUpload
          ? <>
              <div className="cmp-evidence-category-switch" aria-label="Photo category" role="group">
                <Button
                  aria-pressed={activeKind === "BEFORE_MAINTENANCE"}
                  onClick={() => setActiveKind("BEFORE_MAINTENANCE")}
                  type="button"
                  variant={activeKind === "BEFORE_MAINTENANCE" ? "default" : "outline"}
                >
                  Before maintenance
                </Button>
                <Button
                  aria-pressed={activeKind === "AFTER_MAINTENANCE"}
                  onClick={() => setActiveKind("AFTER_MAINTENANCE")}
                  type="button"
                  variant={activeKind === "AFTER_MAINTENANCE" ? "default" : "outline"}
                >
                  After maintenance
                </Button>
              </div>
              <p className="cmp-evidence-instructions">
                {activeKind === "BEFORE_MAINTENANCE"
                  ? "Capture the original problem before beginning the repair."
                  : "Capture the finished repair so the client and administrator can verify the work."}
              </p>
              <Button
                className="cmp-open-camera-button"
                disabled={pendingPhotos.filter(({ kind }) => kind === activeKind).length >= 5 || uploadMutation.isPending}
                onClick={() => void openCamera(activeKind)}
                size="lg"
                type="button"
              >
                <CameraIcon aria-hidden="true" size={20} />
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
                onChange={(event) => void chooseBrowserPhotos(event)}
                ref={fileInput}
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
                    <h3>Photo previews · {pendingPhotos.length}</h3>
                    <div className="cmp-pending-evidence-grid">
                      {pendingPhotos.map((photo) => (
                        <article className="cmp-pending-evidence-photo" key={photo.id}>
                          <img alt={`${attachmentLabel(photo.kind)} preview`} src={photo.previewUrl} />
                          <span>{attachmentLabel(photo.kind)}</span>
                          <div>
                            <Button
                              disabled={uploadMutation.isPending}
                              onClick={() => void openCamera(photo.kind, photo.id)}
                              size="sm"
                              type="button"
                              variant="outline"
                            >
                              <RotateCcw size={14} /> Retake
                            </Button>
                            <Button
                              aria-label="Remove photo"
                              disabled={uploadMutation.isPending}
                              onClick={() => removePhoto(photo)}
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
                    <div className="cmp-evidence-upload-actions">
                      <Button
                        disabled={uploadMutation.isPending || beforePhotos.length === 0}
                        onClick={() => uploadMutation.mutate({ kind: "BEFORE_MAINTENANCE", photos: beforePhotos })}
                        type="button"
                        variant="outline"
                      >
                        <Upload size={15} /> Upload before photos ({beforePhotos.length})
                      </Button>
                      <Button
                        disabled={uploadMutation.isPending || afterPhotos.length === 0}
                        onClick={() => uploadMutation.mutate({ kind: "AFTER_MAINTENANCE", photos: afterPhotos })}
                        type="button"
                        variant="outline"
                      >
                        <Upload size={15} /> Upload after photos ({afterPhotos.length})
                      </Button>
                    </div>
                    {uploadMutation.isPending
                      ? <div aria-label="Uploading photos" aria-valuetext="Uploading maintenance evidence" className="cmp-evidence-upload-progress" role="progressbar"><span /></div>
                      : null}
                    {uploadMutation.isError
                      ? <div className="cmp-evidence-upload-retry" role="alert">
                          <span>Photos are still on this device. Check your connection and retry.</span>
                          <Button
                            disabled={uploadMutation.isPending}
                            onClick={() => {
                              const retryKind = uploadMutation.variables?.kind ?? activeKind;
                              const retryPhotos = pendingPhotos.filter(({ kind }) => kind === retryKind);
                              if (retryPhotos.length) uploadMutation.mutate({ kind: retryKind, photos: retryPhotos });
                            }}
                            size="sm"
                            type="button"
                          >
                            Retry upload
                          </Button>
                        </div>
                      : null}
                  </section>
                : null}

              <p className="cmp-evidence-policy-note">
                Required for resolution: {evidencePolicy?.requireBeforeMaintenancePhoto ? "before photos" : "before photos optional"}
                {" · "}
                {evidencePolicy?.requireAfterMaintenancePhoto ? "after photos" : "after photos optional"}.
              </p>
            </>
          : null}
      </CardContent>
    </Card>
  );
}
