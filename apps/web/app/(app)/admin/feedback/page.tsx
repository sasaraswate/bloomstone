import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { AdminHeader } from '@/components/admin/admin-header';
import { FeedbackTriage } from '@/components/admin/feedback-triage';
import { Badge } from '@/components/ui/badge';
import { SectionTabs } from '@/components/reports/section-tabs';
import { FEEDBACK_STATUS_LABELS, KIND_LABELS, type AdminFeedback } from '@/lib/feedback';
import { apiServer, getMe } from '@/lib/me.server';

export const metadata: Metadata = { title: 'Super-admin: feedback' };

const fmt = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  });

export default async function AdminFeedbackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const me = await getMe();
  if (!me?.isPlatformAdmin) notFound();
  const sp = await searchParams;
  const raw = Array.isArray(sp.status) ? sp.status[0] : sp.status;
  const status = raw && raw in FEEDBACK_STATUS_LABELS ? raw : 'new';
  const data = await apiServer<{ items: AdminFeedback[] }>(
    `/platform/feedback?status=${status}&limit=200`,
  );
  return (
    <>
      <AdminHeader
        title="Feedback"
        active="/admin/feedback"
        text="Sent from inside the app by customers' team members. Reply by email for anything that needs an answer; see docs/launch/SUPPORT.md."
      />
      <SectionTabs
        label="Feedback status"
        tabs={Object.entries(FEEDBACK_STATUS_LABELS).map(
          ([k, label]) => [`/admin/feedback?status=${k}`, label] as const,
        )}
        active={`/admin/feedback?status=${status}`}
      />
      {data.items.length === 0 ? (
        <p className="rounded-lg border bg-card p-6 text-sm text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.items.map((f) => (
            <li key={f.id} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <Badge variant={f.kind === 'problem' ? 'warning' : 'outline'}>
                  {KIND_LABELS[f.kind]}
                </Badge>
                {f.rating ? <span className="tabular-nums">{f.rating}/5</span> : null}
                <Link
                  href={`/admin/tenants/${f.tenantId}`}
                  className="font-medium underline-offset-2 hover:underline"
                >
                  {f.workspace}
                </Link>
                <span className="text-muted-foreground">
                  {f.from} · {f.email} · {fmt(f.createdAt)}
                  {f.page ? ` · ${f.page}` : ''}
                </span>
              </div>
              <p className="whitespace-pre-wrap text-sm">{f.message}</p>
              <FeedbackTriage item={f} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
