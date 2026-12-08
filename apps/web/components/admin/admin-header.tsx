import { SectionTabs } from '@/components/reports/section-tabs';

const ADMIN_TABS = [
  ['/admin', 'Workspaces'],
  ['/admin/plans', 'Plans'],
  ['/admin/feedback', 'Feedback'],
  ['/admin/metrics', 'Beta metrics'],
] as const;

export function AdminHeader({
  title,
  active,
  text,
}: {
  title: string;
  active: string;
  text: string;
}) {
  return (
    <>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Super-admin
        </p>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        <p className="text-sm text-muted-foreground">{text}</p>
      </div>
      <SectionTabs label="Super-admin sections" tabs={ADMIN_TABS} active={active} />
    </>
  );
}
