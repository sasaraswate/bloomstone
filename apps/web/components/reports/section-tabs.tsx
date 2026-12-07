import Link from 'next/link';
import { Button } from '@/components/ui/button';

/** Small tab row linking the pages of one section (e.g. Reports → Overview / Expenses). */
export function SectionTabs({
  label,
  tabs,
  active,
}: {
  label: string;
  tabs: readonly (readonly [href: string, text: string])[];
  active: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {tabs.map(([href, text]) => (
        <Button key={href} asChild size="sm" variant={href === active ? 'secondary' : 'ghost'}>
          <Link href={href} aria-current={href === active ? 'page' : undefined}>
            {text}
          </Link>
        </Button>
      ))}
    </nav>
  );
}
