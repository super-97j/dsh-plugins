/**
 * Host-side rendering of store warnings. The store returns stable codes and raw
 * values; the log text lives here so the store stays language-neutral.
 */
import type { StoreWarning } from './store/index.ts';
/** Render one store warning as the host log line text (without the prefix). */
export declare function formatStoreWarning(warning: StoreWarning): string;
