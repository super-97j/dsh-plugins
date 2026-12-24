/**
 * JS shell for the Rust checkpoint store core.
 *
 * The native core owns all store state and per-session serialization. This
 * module only loads the platform addon, passes plain values and rehydrates the
 * contract's error classes.
 *
 * @module dsh-rewind/store/rust
 */
import { type FileImpact, type PruneStaleReport, type RestoreOutcome, type SkippedPath, type SnapshotStoreOptions, type StoreSession, type StoreWarning } from './contract.ts';
export declare class SnapshotStore {
    private readonly native;
    /** Whether the native core loaded on this platform. */
    readonly available: boolean;
    /** Why the native core is unavailable; null when loaded. */
    readonly unavailableReason: string | null;
    constructor(root: string, opts?: SnapshotStoreOptions);
    isLoaded(sessionId: string): boolean;
    exists(path: string): Promise<boolean>;
    loadSession(session: StoreSession, opts?: {
        readonly force?: boolean;
    }): Promise<{
        warnings: StoreWarning[];
    }>;
    createCheckpoints(sessionId: string, sessionVersion: number, messageIds: readonly string[]): Promise<{
        warnings: StoreWarning[];
    }>;
    captureFirstTouch(sessionId: string, path: string): Promise<{
        recorded: boolean;
        warnings: StoreWarning[];
    }>;
    abandonCurrent(sessionId: string): Promise<void>;
    preview(sessionId: string, messageId: string): Promise<{
        readonly files: readonly FileImpact[];
        readonly skipped: readonly SkippedPath[];
        readonly noCheckpoint: boolean;
    }>;
    restoreAfter(sessionId: string, messageId: string): Promise<RestoreOutcome>;
    pruneStale(opts: {
        readonly keepActiveId?: string;
        readonly maxAgeDays: number;
        readonly dryRun?: boolean;
    }): Promise<PruneStaleReport>;
    readStoreVersion(sessionId: string): Promise<number | null>;
}
