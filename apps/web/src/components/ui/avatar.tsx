import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils.js";

export interface AvatarProps extends HTMLAttributes<HTMLSpanElement> {
  initials: string;
  tone?: "blue" | "teal";
}

export function Avatar({ className, initials, tone = "blue", ...props }: AvatarProps) {
  return (
    <span
      aria-label={props["aria-label"] ?? initials}
      className={cn(`cmp-avatar${tone === "teal" ? " cmp-avatar-teal" : ""}`, className)}
      {...props}
    >
      {initials}
    </span>
  );
}
