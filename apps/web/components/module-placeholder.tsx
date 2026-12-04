import { ConstructionIcon } from 'lucide-react';
import { NavIcon } from '@/components/app-shell/nav-icon';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { NAV_ITEMS } from '@/lib/nav';

/** Honest placeholder for a section that is not built yet. */
export function ModulePlaceholder({ href }: { href: string }) {
  const item = NAV_ITEMS.find((i) => i.href === href);
  if (!item) throw new Error(`Unknown nav item ${href}`);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3">
        <NavIcon name={item.icon} className="size-6 text-primary" />
        <h1 className="text-2xl font-semibold tracking-tight">{item.label}</h1>
        <Badge variant="warning">Not built yet</Badge>
      </div>
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <ConstructionIcon className="size-4 text-muted-foreground" aria-hidden="true" />
            Planned for playbook Prompt {item.prompt}
          </CardTitle>
          <CardDescription>{item.summary}</CardDescription>
        </CardHeader>
        <CardContent>
          <p className="text-sm text-muted-foreground">
            This page is a navigation placeholder. No data is shown and nothing here is connected
            yet.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
