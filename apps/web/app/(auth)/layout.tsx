import type { ReactNode } from 'react';

/** Centered layout for sign-in, sign-up, onboarding and invitation screens. */
export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col items-center justify-center gap-6 bg-background p-4">
      <div className="flex items-center gap-2 font-semibold">
        <span
          aria-hidden="true"
          className="grid size-8 place-items-center rounded-md bg-primary text-primary-foreground"
        >
          B
        </span>
        <span className="text-lg">Bloomstone</span>
      </div>
      <main className="w-full max-w-md">{children}</main>
      <p className="text-xs text-muted-foreground">Development build. Sample data only.</p>
    </div>
  );
}
