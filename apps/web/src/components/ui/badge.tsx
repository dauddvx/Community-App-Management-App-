import { cva, type VariantProps } from "class-variance-authority";
import type { HTMLAttributes } from "react";
import { cn } from "../../lib/utils.js";

const badgeVariants = cva(
  "inline-flex w-fit items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-semibold leading-none",
  {
    variants: {
      variant: {
        default: "bg-cmp-badge text-cmp-text",
        primary: "bg-cmp-blue/10 text-cmp-blue",
        success: "bg-cmp-success/10 text-cmp-success",
        warning: "bg-amber-500/15 text-cmp-warning-ink",
        danger: "bg-cmp-danger/10 text-cmp-danger",
        info: "bg-cmp-teal/10 text-cmp-teal",
        outline: "border border-cmp-border bg-cmp-badge-outline text-cmp-secondary"
      }
    },
    defaultVariants: {
      variant: "default"
    }
  }
);

export interface BadgeProps
  extends HTMLAttributes<HTMLSpanElement>,
    VariantProps<typeof badgeVariants> {}

export function Badge({ className, variant, ...props }: BadgeProps) {
  return <span className={cn(badgeVariants({ variant }), className)} {...props} />;
}
