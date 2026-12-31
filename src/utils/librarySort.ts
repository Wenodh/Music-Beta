/**
 * Compare optional provider metadata without allowing missing values to crash Library sorting.
 */
export const compareLibraryText = (left: unknown, right: unknown): number =>
    String(left ?? '').localeCompare(String(right ?? ''), undefined, { sensitivity: 'base' });
