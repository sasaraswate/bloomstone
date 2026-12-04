import Link from 'next/link';

export function Brand() {
  return (
    <Link href="/dashboard" className="flex items-center gap-2 font-semibold">
      <span
        aria-hidden="true"
        className="grid size-7 place-items-center rounded-md bg-primary text-sm text-primary-foreground"
      >
        B
      </span>
      <span>Bloomstone</span>
      <span className="rounded bg-warning/10 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-warning">
        Dev
      </span>
    </Link>
  );
}
