import { redirect } from 'next/navigation';

/** Expenses moved to their own tab (/expenses); keep old links and bookmarks working. */
export default async function OldExpensesPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const sp = await searchParams;
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(sp)) {
    for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) q.append(k, one);
  }
  const qs = q.toString();
  redirect(qs ? `/expenses?${qs}` : '/expenses');
}
