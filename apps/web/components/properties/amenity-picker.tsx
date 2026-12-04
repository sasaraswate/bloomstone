'use client';

import type { Amenity } from '@/lib/properties';

/** Checkbox grid of amenities grouped by category. */
export function AmenityPicker({
  id,
  amenities,
  value,
  onChange,
  disabled,
}: {
  id: string;
  amenities: Amenity[];
  value: string[];
  onChange: (keys: string[]) => void;
  disabled?: boolean;
}) {
  const toggle = (key: string, on: boolean) =>
    onChange(on ? [...new Set([...value, key])] : value.filter((k) => k !== key));
  return (
    <div className="flex flex-wrap gap-2">
      {amenities.map((a) => {
        const inputId = `${id}-${a.key}`;
        const checked = value.includes(a.key);
        return (
          <label
            key={a.key}
            htmlFor={inputId}
            className="flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:disabled]:cursor-not-allowed has-[:disabled]:opacity-60"
          >
            <input
              id={inputId}
              type="checkbox"
              className="accent-primary"
              checked={checked}
              disabled={disabled}
              onChange={(e) => toggle(a.key, e.target.checked)}
            />
            {a.label}
          </label>
        );
      })}
    </div>
  );
}

/** Read-only chips. */
export function AmenityList({ amenities, keys }: { amenities: Amenity[]; keys: string[] }) {
  if (keys.length === 0) return <p className="text-sm text-muted-foreground">None listed.</p>;
  const label = (k: string) => amenities.find((a) => a.key === k)?.label ?? k;
  return (
    <ul className="flex flex-wrap gap-1.5">
      {keys.map((k) => (
        <li key={k} className="rounded-full bg-secondary px-2.5 py-0.5 text-xs">
          {label(k)}
        </li>
      ))}
    </ul>
  );
}
