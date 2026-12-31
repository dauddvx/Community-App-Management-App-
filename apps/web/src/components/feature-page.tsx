import type { ReactNode } from "react";
import { ApiRequestError } from "../services/cmp-api.js";

export function dateTime(value: string): string {
  return new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short"
  }).format(new Date(value));
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : "Something went wrong. Please try again.";
}

export function ErrorNotice({ error, showDetails = false }: { error: unknown; showDetails?: boolean }) {
  if (!error) return null;
  const details = showDetails && error instanceof ApiRequestError ? error.details : undefined;
  return (
    <div className="cmp-feature-error" role="alert">
      <div>{errorMessage(error)}</div>
      {details?.length
        ? <ul>{details.map((detail, index) => (
            <li key={`${detail.path}-${index}`}>
              {detail.path ? <><strong>{detail.path.replace(/^body\./, "")}</strong>: </> : null}
              {detail.message}
            </li>
          ))}</ul>
        : null}
    </div>
  );
}

export function PageHeading({
  eyebrow,
  title,
  description,
  action
}: {
  eyebrow: string;
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="cmp-page-heading cmp-feature-heading">
      <div>
        <p className="cmp-eyebrow">{eyebrow}</p>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action ? <div className="cmp-heading-actions">{action}</div> : null}
    </div>
  );
}
