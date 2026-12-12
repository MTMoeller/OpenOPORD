import { cn } from './cn';

export interface BannerProps {
  /** Banner text, for example "UNCLASSIFIED" or "CUI//REL TO COALITION". */
  text: string;
  background: string;
  color: string;
  position: 'top' | 'bottom';
  className?: string;
}

/**
 * The marking banner. Every screen shows one at the top and one at the bottom (SPEC section 3, item 1). Screen readers
 * hear "Marking:" before the text.
 */
export function Banner({ text, background, color, position, className }: BannerProps) {
  return (
    <div
      data-marking-banner={position}
      className={cn(
        'sticky z-40 w-full px-2 py-0.5 text-center text-xs font-bold uppercase tracking-wider print:static',
        position === 'top' ? 'top-0' : 'bottom-0',
        className,
      )}
      style={{ background, color }}
    >
      <span className="sr-only">Marking: </span>
      {text}
    </div>
  );
}
