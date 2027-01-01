import { forwardRef, type InputHTMLAttributes } from "react";
import { cn } from "../../lib/utils.js";

export type InputProps = InputHTMLAttributes<HTMLInputElement>;

export const Input = forwardRef<HTMLInputElement, InputProps>(
  ({ className, ...props }, ref) => (
    <input
      className={cn(
        "h-10 w-full rounded-lg border border-cmp-border bg-cmp-surface px-3 text-sm text-cmp-text shadow-sm outline-none transition placeholder:text-cmp-secondary focus:border-cmp-blue focus:ring-4 focus:ring-cmp-blue/10 disabled:cursor-not-allowed disabled:opacity-60",
        className
      )}
      ref={ref}
      {...props}
    />
  )
);

Input.displayName = "Input";
