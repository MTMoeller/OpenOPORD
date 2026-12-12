import { type ClassValue, clsx } from 'clsx';

/** Joins class names, skipping falsy values. */
export function cn(...values: ClassValue[]): string {
  return clsx(values);
}
