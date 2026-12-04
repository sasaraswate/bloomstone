'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { activeNavHref, NAV_ITEMS } from '@/lib/nav';
import { cn } from '@/lib/utils';
import { NavIcon } from './nav-icon';

export function NavLinks({ onNavigate }: { onNavigate?: () => void }) {
  const active = activeNavHref(usePathname());
  return (
    <ul className="flex flex-col gap-1">
      {NAV_ITEMS.map((item) => {
        const isActive = item.href === active;
        return (
          <li key={item.href}>
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive ? 'page' : undefined}
              className={cn(
                'flex items-center gap-3 rounded-md px-3 py-2 text-sm font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground',
                isActive && 'bg-accent text-accent-foreground',
              )}
            >
              <NavIcon name={item.icon} className="size-4" />
              {item.label}
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
