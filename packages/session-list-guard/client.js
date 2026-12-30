/**
 * Client half of dsh-session-list-guard.
 *
 * DSH can briefly show a workspace with only the active conversation when the
 * browser's Session summary map missed cold sessions during startup or an
 * incremental removal event. Workspace membership stays intact, and the Host
 * still returns every stored Session through `session.list`. This guard detects
 * that mismatch and calls the public `ctx.sessions.refresh()` API.
 *
 * It never edits Workspace state, archives, ordering, or Session files. Retries
 * are bounded per missing-session set so a genuinely deleted Session does not
 * cause an endless request loop.
 * It also restores a missing main-view `permissions` projection so the
 * composer's access-mode and Auto review selector stay available.
 * Both repairs use only public Client service APIs.
 */

window.__ModuleLoader__.load({
  id: 'dsh-session-list-guard',
  factory() {
    const LOG_PREFIX = '[session-list-guard]'
    const RETRY_DELAYS_MS = [300, 1000, 3000, 8000, 15000]
    const WATCHDOG_MS = 15000
    const FOCUS_THROTTLE_MS = 2000
    const BOOT_REFRESH_MS = [500, 2000]

    /**
     * Return Workspace-member Session ids absent from the ready Client catalog.
     * Pending baselines are skipped: they have no authoritative membership yet.
     */
    function missingSummaryIds(sessionsSnapshot, workspaceSnapshot) {
      if (
        sessionsSnapshot === null || sessionsSnapshot === undefined
        || workspaceSnapshot === null || workspaceSnapshot === undefined
        || sessionsSnapshot.phase !== 'ready'
        || workspaceSnapshot.phase !== 'ready'
      ) return []
      const present = new Set(Array.isArray(sessionsSnapshot.ids) ? sessionsSnapshot.ids : [])
      const missing = new Set()
      for (const workspace of Array.isArray(workspaceSnapshot.items) ? workspaceSnapshot.items : []) {
        for (const id of Array.isArray(workspace.sessionIds) ? workspace.sessionIds : []) {
          if (!present.has(id)) missing.add(id)
        }
      }
      return [...missing]
    }

    /** Ready main-view Session ids: the sessions whose composer is on screen. */
    function mainViewSessionIds(sessionsSnapshot) {
      if (sessionsSnapshot === null || sessionsSnapshot === undefined
        || sessionsSnapshot.phase !== 'ready') return []
      const rows = sessionsSnapshot.byId ?? {}
      const ids = []
      for (const [id, row] of Object.entries(rows)) {
        if (row !== null && row !== undefined && (row.retainedBy?.mainView ?? 0) > 0) {
          ids.push(row.id ?? id)
        }
      }
      return ids
    }

    /**
     * Return currently viewed Session ids whose permission projection is still
     * absent. The composer hides its entire access selector in that state.
     */
    function missingPermissionProjectionIds(sessionsSnapshot) {
      const projections = sessionsSnapshot?.projectionsBySession ?? {}
      return mainViewSessionIds(sessionsSnapshot)
        .filter(id => projections[id]?.values?.permissions === undefined)
    }

    /**
     * Read one Session's exact projections over the public Remote and land a
     * missing `permissions` value on the Session's projection store.
     *
     * DSH 0.4.1's `sessions.refreshProjections(id)` returns early once that
     * Session's projection load is `ready`, so a value that never arrived in a
     * baseline stays absent. `remote.session.projections` is the same read the
     * refresh performs, and `store.apply` is the store method a baseline frame
     * uses. Both are feature-detected so a reshaped client skips the fallback.
     */
    function createPermissionProjectionFetcher(options) {
      const { sessions, remote } = options
      return async function fetchPermissionProjection(sessionId) {
        const api = remote !== null && remote !== undefined ? remote.session : undefined
        if (api === null || api === undefined || typeof api.projections !== 'function') return false
        let result
        try {
          result = await api.projections({ sessionId })
        } catch (_error) {
          return false
        }
        const value = result !== null && result !== undefined && result.ok === true ? result.value : null
        if (value === null || value === undefined || value.kind !== 'sequenced') return false
        const values = value.values
        if (values === null || values === undefined || typeof values !== 'object') return false
        if (values.permissions === undefined) return false
        const binding = typeof sessions.binding === 'function' ? sessions.binding(sessionId) : undefined
        const store = binding?.session?.projections
        if (store === null || store === undefined || typeof store.apply !== 'function') return false
        try {
          store.apply('permissions', values.permissions, value.asOfSeq)
        } catch (_error) {
          return false
        }
        return true
      }
    }

    /**
     * The permission-catalog store the composer's access selector reads.
     *
     * DSH keeps it inside its permission-presets UI plugin; the only handle
     * from outside is that slot registration's inject factory, which returns
     * the same `permissionCatalog` observable the component consumes. Returns
     * null when that UI is absent or shaped differently.
     */
    function permissionCatalogStore(ctx, sessionId) {
      try {
        const slots = ctx.reflect?.get?.('slots') ?? ctx.slots
        if (slots === null || slots === undefined || typeof slots.entries !== 'function') return null
        const entries = slots.entries('conversation.input.permission')
        if (!Array.isArray(entries)) return null
        for (const entry of entries) {
          if (entry === null || entry === undefined) continue
          if (entry.module !== '@deepseek-ai/dsh-client-ui-permission-presets') continue
          if (typeof entry.inject !== 'function') continue
          const store = entry.inject(sessionId)?.hooks?.permissionCatalog
          if (store !== null && store !== undefined
            && typeof store.getSnapshot === 'function' && typeof store.set === 'function') return store
        }
      } catch (_error) {
        return null
      }
      return null
    }

    /**
     * Re-fill the composer's permission catalog when DSH left it empty.
     *
     * The selector renders only while this store carries a complete catalog.
     * After DSH 0.4.1 a startup read can be lost (its result is fenced by the
     * connection generation and nothing retries it), leaving the store at
     * `value: null` while the Host still answers `permissionPresets.catalog`.
     * Fetch it through the public Remote and publish it on the same store the
     * directory publishes to. Bounded retries match the projection repair.
     */
    function createPermissionCatalogRepairController(options) {
      const {
        sessions,
        ctx,
        remote,
        logger = console,
        retryDelaysMs = RETRY_DELAYS_MS,
        setTimer = (fn, ms) => setTimeout(fn, ms),
        clearTimer = (id) => clearTimeout(id),
      } = options
      let disposed = false
      let timer = null
      let repairing = null
      let retryCount = 0
      let lastKey = ''
      let exhausted = false

      const currentKey = () => mainViewSessionIds(sessions.list.getSnapshot())[0] ?? ''
      const needsRepair = () => {
        const key = currentKey()
        if (key === '') return false
        const store = permissionCatalogStore(ctx, key)
        if (store === null) return false
        const snapshot = store.getSnapshot()
        return snapshot === null || snapshot === undefined
          || snapshot.value === null || snapshot.value === undefined
      }
      const clearPending = () => {
        if (timer !== null) {
          clearTimer(timer)
          timer = null
        }
      }
      const reset = () => {
        clearPending()
        retryCount = 0
        lastKey = ''
        exhausted = false
      }
      const schedule = (delay) => {
        if (disposed || timer !== null || repairing !== null) return
        timer = setTimer(() => {
          timer = null
          void repair()
        }, delay)
      }

      function repair() {
        if (disposed) return Promise.resolve()
        if (repairing !== null) return repairing
        if (!needsRepair()) {
          reset()
          return Promise.resolve()
        }
        const key = currentKey()
        repairing = (async () => {
          try {
            const api = remote !== null && remote !== undefined ? remote : undefined
            if (api !== undefined && typeof api.catalog === 'function') {
              const result = await api.catalog()
              if (result !== null && result !== undefined && result.ok === true
                && result.value !== null && result.value !== undefined) {
                const store = permissionCatalogStore(ctx, key)
                if (store !== null) store.set({ value: result.value })
              }
            }
          } catch (error) {
            logger.warn(`${LOG_PREFIX} permission catalog refresh failed`, error)
          } finally {
            repairing = null
            if (disposed) return
            if (!needsRepair()) {
              retryCount = 0
              lastKey = ''
              exhausted = false
              return
            }
            if (key !== lastKey) {
              lastKey = key
              retryCount = 0
              exhausted = false
            }
            if (retryCount < retryDelaysMs.length) {
              const delay = retryDelaysMs[retryCount]
              retryCount += 1
              schedule(delay)
            } else exhausted = true
          }
        })()
        return repairing
      }

      function check() {
        if (disposed) return
        if (!needsRepair()) {
          reset()
          return
        }
        const key = currentKey()
        if (key !== lastKey) {
          lastKey = key
          retryCount = 0
          exhausted = false
          clearPending()
        }
        if (exhausted) return
        schedule(0)
      }

      function refreshNow() {
        if (disposed) return Promise.resolve()
        clearPending()
        retryCount = 0
        exhausted = false
        lastKey = currentKey()
        return repair()
      }

      function dispose() {
        disposed = true
        clearPending()
      }

      return { check, refreshNow, dispose, needsRepair }
    }

    /**
     * Create the stateful recovery controller without touching the DOM.
     * Timers are injected so the retry policy can be tested deterministically.
     */
    function createRecoveryController(options) {
      const {
        sessions,
        workspaces,
        logger = console,
        retryDelaysMs = RETRY_DELAYS_MS,
        setTimer = (fn, ms) => setTimeout(fn, ms),
        clearTimer = (id) => clearTimeout(id),
      } = options
      let disposed = false
      let timer = null
      let refreshing = null
      let retryCount = 0
      let lastMissingKey = ''
      let exhausted = false

      const target = () => {
        const sessionSnapshot = sessions.list.getSnapshot()
        const workspaceSnapshot = workspaces.list.getSnapshot()
        const missing = missingSummaryIds(sessionSnapshot, workspaceSnapshot)
        const pending = sessionSnapshot === null || sessionSnapshot === undefined
          || sessionSnapshot.phase !== 'ready'
        return {
          needsRefresh: pending || missing.length > 0,
          key: pending ? `pending:${sessionSnapshot?.phase ?? 'undefined'}` : missing.join('|'),
        }
      }

      const clearPending = () => {
        if (timer !== null) {
          clearTimer(timer)
          timer = null
        }
      }

      const schedule = (delay) => {
        if (disposed || timer !== null || refreshing !== null) return
        timer = setTimer(() => {
          timer = null
          void refresh()
        }, delay)
      }

      const reset = () => {
        clearPending()
        retryCount = 0
        lastMissingKey = ''
        exhausted = false
      }

      /** Bounded reconciliation for a known Workspace/list mismatch. */
      function refresh() {
        if (disposed) return Promise.resolve()
        if (refreshing !== null) return refreshing
        if (!target().needsRefresh) {
          reset()
          return Promise.resolve()
        }
        refreshing = (async () => {
          try {
            await sessions.refresh()
          } catch (error) {
            logger.warn(`${LOG_PREFIX} session refresh failed`, error)
          } finally {
            refreshing = null
            if (disposed) return
            const state = target()
            if (!state.needsRefresh) {
              retryCount = 0
              lastMissingKey = ''
              exhausted = false
              return
            }
            if (state.key !== lastMissingKey) {
              lastMissingKey = state.key
              retryCount = 0
              exhausted = false
            }
            if (retryCount < retryDelaysMs.length) {
              const delay = retryDelaysMs[retryCount]
              retryCount += 1
              schedule(delay)
            } else exhausted = true
          }
        })()
        return refreshing
      }

      /** Watch snapshot updates and schedule one immediate reconciliation. */
      function check() {
        if (disposed) return
        const state = target()
        if (!state.needsRefresh) {
          reset()
          return
        }
        if (state.key !== lastMissingKey) {
          lastMissingKey = state.key
          retryCount = 0
          exhausted = false
          clearPending()
        }
        if (exhausted) return
        schedule(0)
      }

      /**
       * Unconditionally repull once on connection establishment or app focus,
       * then arm the bounded mismatch retry if rows are still absent.
       */
      function refreshNow() {
        if (disposed) return Promise.resolve()
        if (refreshing !== null) return refreshing
        clearPending()
        retryCount = 0
        exhausted = false
        lastMissingKey = target().key
        refreshing = (async () => {
          try {
            await sessions.refresh()
          } catch (error) {
            logger.warn(`${LOG_PREFIX} session refresh failed`, error)
          } finally {
            refreshing = null
            if (disposed) return
            const state = target()
            if (state.needsRefresh) {
              lastMissingKey = state.key
              retryCount = 0
              exhausted = false
              schedule(0)
            } else {
              retryCount = 0
              lastMissingKey = ''
              exhausted = false
            }
          }
        })()
        return refreshing
      }

      function dispose() {
        disposed = true
        clearPending()
      }

      return {
        check,
        refreshNow,
        dispose,
        needsRefresh: () => target().needsRefresh,
      }
    }

    /**
     * Repair a missing permission projection for the currently viewed Session
     * through the public `sessions.refreshProjections()` API. Retries are
     * bounded so profiles without a permission service do not poll forever.
     */
    function createProjectionRepairController(options) {
      const {
        sessions,
        fetchPermission = null,
        logger = console,
        retryDelaysMs = RETRY_DELAYS_MS,
        setTimer = (fn, ms) => setTimeout(fn, ms),
        clearTimer = (id) => clearTimeout(id),
      } = options
      let disposed = false
      let timer = null
      let repairing = null
      let retryCount = 0
      let lastMissingKey = ''
      let exhausted = false

      const currentMissing = () => missingPermissionProjectionIds(sessions.list.getSnapshot())
      const clearPending = () => {
        if (timer !== null) {
          clearTimer(timer)
          timer = null
        }
      }
      const reset = () => {
        clearPending()
        retryCount = 0
        lastMissingKey = ''
        exhausted = false
      }
      const schedule = (delay) => {
        if (disposed || timer !== null || repairing !== null) return
        timer = setTimer(() => {
          timer = null
          void repair()
        }, delay)
      }

      function repair() {
        if (disposed) return Promise.resolve()
        if (repairing !== null) return repairing
        const ids = currentMissing()
        if (ids.length === 0) {
          reset()
          return Promise.resolve()
        }
        repairing = (async () => {
          try {
            await Promise.allSettled(ids.map(id => sessions.refreshProjections(id)))
            // DSH 0.4.1 no-ops refreshProjections for a Session whose load is
            // already 'ready' — read the exact values directly when the
            // refresh left the permission projection absent.
            if (typeof fetchPermission === 'function') {
              const remaining = currentMissing()
              if (remaining.length > 0) {
                await Promise.allSettled(remaining.map(id => fetchPermission(id)))
              }
            }
          } catch (error) {
            logger.warn(`${LOG_PREFIX} permission projection refresh failed`, error)
          } finally {
            repairing = null
            if (disposed) return
            const missing = currentMissing()
            if (missing.length === 0) {
              retryCount = 0
              lastMissingKey = ''
              exhausted = false
              return
            }
            const key = missing.join('|')
            if (key !== lastMissingKey) {
              lastMissingKey = key
              retryCount = 0
              exhausted = false
            }
            if (retryCount < retryDelaysMs.length) {
              const delay = retryDelaysMs[retryCount]
              retryCount += 1
              schedule(delay)
            } else exhausted = true
          }
        })()
        return repairing
      }

      function check() {
        if (disposed) return
        const missing = currentMissing()
        if (missing.length === 0) {
          reset()
          return
        }
        const key = missing.join('|')
        if (key !== lastMissingKey) {
          lastMissingKey = key
          retryCount = 0
          exhausted = false
          clearPending()
        }
        if (exhausted) return
        schedule(0)
      }

      function refreshNow() {
        if (disposed) return Promise.resolve()
        clearPending()
        retryCount = 0
        exhausted = false
        lastMissingKey = currentMissing().join('|')
        return repair()
      }

      function dispose() {
        disposed = true
        clearPending()
      }

      return {
        check,
        refreshNow,
        dispose,
        needsRepair: () => currentMissing().length > 0,
      }
    }

    /**
     * Wire the recovery controller to live DSH snapshots, window attention,
     * boot follow-ups, and a lightweight watchdog. Returns one idempotent
     * disposer; dependencies are injectable for tests.
     */
    function installGuard(ctx, environment = {}) {
      const win = environment.window !== undefined
        ? environment.window
        : (typeof window !== 'undefined' ? window : undefined)
      const doc = environment.document !== undefined
        ? environment.document
        : (typeof document !== 'undefined' ? document : undefined)
      const setTimer = environment.setTimeout ?? ((fn, ms) => setTimeout(fn, ms))
      const clearTimer = environment.clearTimeout ?? ((id) => clearTimeout(id))
      const setIntervalFn = environment.setInterval ?? ((fn, ms) => setInterval(fn, ms))
      const clearIntervalFn = environment.clearInterval ?? ((id) => clearInterval(id))
      const now = environment.now ?? (() => Date.now())
      const logger = environment.logger ?? console
      const controller = createRecoveryController({
        sessions: ctx.sessions,
        workspaces: ctx.workspaces,
        logger,
        retryDelaysMs: environment.retryDelaysMs ?? RETRY_DELAYS_MS,
        setTimer,
        clearTimer,
      })
      const projectionRepair = createProjectionRepairController({
        sessions: ctx.sessions,
        fetchPermission: createPermissionProjectionFetcher({
          sessions: ctx.sessions,
          remote: sessionRemoteApi(ctx),
        }),
        logger,
        retryDelaysMs: environment.retryDelaysMs ?? RETRY_DELAYS_MS,
        setTimer,
        clearTimer,
      })
      const catalogRepair = createPermissionCatalogRepairController({
        sessions: ctx.sessions,
        ctx,
        remote: permissionPresetsRemote(ctx),
        logger,
        retryDelaysMs: environment.retryDelaysMs ?? RETRY_DELAYS_MS,
        setTimer,
        clearTimer,
      })
      const offs = []
      let disposed = false
      let disposedOnce = false
      let lastFocusRefresh = -Infinity

      offs.push(ctx.sessions.list.subscribe(() => {
        controller.check()
        projectionRepair.check()
        catalogRepair.check()
      }))
      offs.push(ctx.workspaces.list.subscribe(() => { controller.check() }))
      offs.push(ctx.connection.generation.subscribe(() => {
        if (ctx.connection.generation.getSnapshot() !== undefined) {
          void controller.refreshNow()
          void projectionRepair.refreshNow()
          void catalogRepair.refreshNow()
        }
      }))

      const watchdog = setIntervalFn(() => {
        controller.check()
        projectionRepair.check()
        catalogRepair.check()
      }, environment.watchdogMs ?? WATCHDOG_MS)
      const bootTimers = (environment.bootRefreshMs ?? BOOT_REFRESH_MS).map(ms => setTimer(() => {
        if (!disposed) {
          void controller.refreshNow()
          void projectionRepair.refreshNow()
          void catalogRepair.refreshNow()
        }
      }, ms))
      const onAttention = () => {
        if (disposed) return
        if (doc !== undefined && doc.visibilityState === 'hidden') return
        const time = now()
        if (time - lastFocusRefresh < FOCUS_THROTTLE_MS) return
        lastFocusRefresh = time
        if (controller.needsRefresh() || projectionRepair.needsRepair() || catalogRepair.needsRepair()) {
          void controller.refreshNow()
          void projectionRepair.refreshNow()
          void catalogRepair.refreshNow()
        } else {
          controller.check()
          projectionRepair.check()
          catalogRepair.check()
        }
      }
      const onVisibility = () => {
        if (doc !== undefined && doc.visibilityState === 'visible') onAttention()
      }
      win?.addEventListener?.('focus', onAttention)
      doc?.addEventListener?.('visibilitychange', onVisibility)

      controller.check()
      projectionRepair.check()
      catalogRepair.check()
      if (ctx.connection.generation.getSnapshot() !== undefined) {
        void controller.refreshNow()
        void projectionRepair.refreshNow()
        void catalogRepair.refreshNow()
      }

      return () => {
        if (disposedOnce) return
        disposedOnce = true
        disposed = true
        clearIntervalFn(watchdog)
        for (const id of bootTimers) clearTimer(id)
        win?.removeEventListener?.('focus', onAttention)
        doc?.removeEventListener?.('visibilitychange', onVisibility)
        for (const off of offs.splice(0)) {
          try { off?.() } catch (_error) {}
        }
        controller.dispose()
        projectionRepair.dispose()
        catalogRepair.dispose()
      }
    }

    /** The generated permission-presets Remote namespace, when the client has it. */
    function permissionPresetsRemote(ctx) {
      try {
        return ctx.reflect?.get?.('remote:permissionPresets') ?? undefined
      } catch (_error) {
        return undefined
      }
    }

    /**
     * Resolve the generated `remote.session` namespace without adding it to
     * `inject`: the guard must still activate on a client that has no such
     * namespace, and a missing one just disables the direct-fetch fallback.
     */
    function sessionRemoteApi(ctx) {
      try {
        return { session: ctx.remote.session }
      } catch (_error) {
        return undefined
      }
    }

    return {
      inject: ['sessions', 'workspaces', 'connection', 'remote', 'remote:session'],
      apply(ctx) {
        ctx.effect(() => installGuard(ctx), 'session-list-guard: sync watchdog')
      },
      // Pure helpers exposed for deterministic unit tests.
      missingSummaryIds,
      missingPermissionProjectionIds,
      mainViewSessionIds,
      permissionCatalogStore,
      createPermissionProjectionFetcher,
      createPermissionCatalogRepairController,
      createRecoveryController,
      createProjectionRepairController,
      installGuard,
      RETRY_DELAYS_MS,
      WATCHDOG_MS,
      FOCUS_THROTTLE_MS,
      BOOT_REFRESH_MS,
    }
  },
})
