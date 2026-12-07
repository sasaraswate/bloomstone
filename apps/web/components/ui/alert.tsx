import { AlertCircleIcon, CheckCircle2Icon, InfoIcon, TriangleAlertIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils';

const STYLES = {
  error: { cls: 'border-destructive/30 bg-destructive/5 text-destructive', Icon: AlertCircleIcon },
  success: { cls: 'border-success/30 bg-success/5 text-success', Icon: CheckCircle2Icon },
  warning: { cls: 'border-warning/30 bg-warning/5 text-foreground', Icon: TriangleAlertIcon },
  info: { cls: 'border-border bg-muted text-foreground', Icon: InfoIcon },
} as const;

/** Inline message. Errors are announced to screen readers. */
export function Alert({
  variant = 'info',
  children,
  className,
}: {
  variant?: keyof typeof STYLES;
  children: ReactNode;
  className?: string;
}) {
  const { cls, Icon } = STYLES[variant];
  return (
    <div
      role={variant === 'error' ? 'alert' : 'status'}
      className={cn('flex items-start gap-2 rounded-md border px-3 py-2 text-sm', cls, className)}
    >
      <Icon className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div className="min-w-0 break-words">{children}</div>
    </div>
  );
}
