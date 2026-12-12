import { Tabs as Radix } from 'radix-ui';
import type { ReactNode } from 'react';
import { cn } from './cn';

export interface TabItem {
  value: string;
  label: ReactNode;
  content: ReactNode;
}

/** Keyboard-accessible tabs (arrow keys move between tabs). */
export function Tabs({
  items,
  value,
  onValueChange,
  label,
}: {
  items: readonly TabItem[];
  value: string;
  onValueChange: (value: string) => void;
  label: string;
}) {
  return (
    <Radix.Root value={value} onValueChange={onValueChange}>
      <Radix.List aria-label={label} className="flex gap-1 overflow-x-auto border-b border-line">
        {items.map((t) => (
          <Radix.Trigger
            key={t.value}
            value={t.value}
            className={cn(
              '-mb-px border-b-2 border-transparent px-3 py-2 text-sm font-medium whitespace-nowrap text-muted',
              'hover:text-ink focus-visible:outline-2 focus-visible:outline-focus',
              'data-[state=active]:border-accent data-[state=active]:text-ink',
            )}
          >
            {t.label}
          </Radix.Trigger>
        ))}
      </Radix.List>
      {items.map((t) => (
        <Radix.Content key={t.value} value={t.value} className="pt-4 focus-visible:outline-none">
          {t.content}
        </Radix.Content>
      ))}
    </Radix.Root>
  );
}
