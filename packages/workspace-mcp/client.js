/**
 * Workspace MCP — the Client half.
 *
 * A Settings section and a workspace context-menu dialog for choosing which
 * MCP servers a workspace may use. The Host owns the allowlists and applies
 * them to each Agent; this half only reads, edits, and saves one record.
 */

window.__ModuleLoader__.load({
  id: 'dsh-workspace-mcp',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useMemo, useRef, useState } = React

    const ROUTE = '/workspace-mcp'
    const NS = 'workspace-mcp'

    // Dictionaries are inlined: the browser bundle cannot read the package's
    // locale JSON files, which exist for the Plugin Manager display metadata.
    const EN = {
      "nav": "Workspace MCP",
      "title": "Workspace MCP",
      "intro": "Choose which MCP servers a workspace's sessions may use. Workspaces without a record inherit every MCP server; saved changes apply from the session's next step. Only tools, resources, and instructions are filtered — global MCP connections stay connected.",
      "loading": "Loading…",
      "retry": "Retry",
      "workspace": "Workspace",
      "noWorkspaces": "No workspaces yet. Create a session in a directory first, then come back.",
      "configuredMark": "configured",
      "modeLabel": "MCP mode",
      "modeInherit": "Inherit all",
      "modeCustom": "Only selected",
      "inheritingTitle": "Inherits every MCP server",
      "inheritingNote": "This workspace has no record of its own, so sessions here get every available MCP server.",
      "customTitle": "Only selected MCP servers",
      "customNote": "{count} of {total} available servers selected.",
      "customNoteUnavailable": "{count} of {total} available servers selected; {unavailable} saved server(s) are currently unavailable.",
      "noServersSelected": "No MCP servers are selected. MCP tools, resource entry points, and server instructions are hidden in this workspace.",
      "noEffectiveServers": "No MCP server is active right now; {count} saved server(s) are currently unavailable. While no server is active, MCP tools and resource entry points are hidden.",
      "serversLabel": "MCP servers",
      "serversEmpty": "No available MCP servers found in this configuration. Add or enable one in Connectors / Plugins first.",
      "selectAll": "Select all",
      "clearAll": "Clear all",
      "statusConnected": "Connected · {count} tools",
      "statusConfigured": "Configured",
      "statusConfiguredTools": "Configured · {count} tools",
      "statusConnecting": "Connecting…",
      "statusFailed": "Connection failed",
      "statusWaitingAuth": "Waiting for authorization",
      "unavailableLabel": "Saved but currently unavailable",
      "unavailableHint": "These names stay in the allowlist and take effect again when the server returns. Remove any you no longer need.",
      "remove": "Remove",
      "unsaved": "Unsaved changes",
      "discard": "Discard changes",
      "discardHint": "Save or discard your changes first.",
      "onDemandNote": "Tools loaded on demand into a live session may stay visible after a change, but their calls are blocked.",
      "confirmResetTitle": "Reset this workspace to inherit all MCP servers?",
      "confirmResetNote": "This removes its allowlist, so every available MCP server becomes usable here again.",
      "confirmReset": "Reset to inherit all",
      "cancel": "Cancel",
      "save": "Save",
      "saving": "Saving…",
      "saved": "Saved. Applies from the next step.",
      "reset": "Reset to inherit all",
      "resetDone": "Cleared. This workspace inherits every MCP server again.",
      "appliesNextStep": "Takes effect from the session's next step.",
      "storeHint": "Stored in {file}",
      "menu.configure": "Configure workspace MCP",
      "close": "Close",
      "loadingFailed": "Could not load the configuration: {error}",
      "requestFailed": "Request failed: {error}",
      "degradedTitle": "Configuration file could not be read",
      "degradedNote": "The plugin started with empty allowlists, so all workspaces currently inherit every MCP server.",
      "degradedBackup": "The unreadable file was backed up to {file}.",
    }

    const ZH = {
      "nav": "工作区 MCP",
      "title": "工作区 MCP",
      "intro": "按工作区选择该工作区的会话能使用哪些 MCP 服务器。未配置的工作区沿用全部 MCP；保存后从会话的下一个步骤开始生效。这里只过滤工具、资源入口和服务器指令，不会卸载全局 MCP 连接。",
      "loading": "加载中…",
      "retry": "重试",
      "workspace": "工作区",
      "noWorkspaces": "还没有工作区。先在某个目录里开始一次会话，再回来这里。",
      "configuredMark": "已配置",
      "modeLabel": "MCP 启用方式",
      "modeInherit": "沿用全部",
      "modeCustom": "仅启用所选",
      "inheritingTitle": "沿用全部 MCP",
      "inheritingNote": "这个工作区没有自己的记录，该工作区的会话可以使用所有可用的 MCP 服务器。",
      "customTitle": "仅启用所选 MCP",
      "customNote": "已选 {count} / {total} 个可用服务器。",
      "customNoteUnavailable": "已选 {count} / {total} 个可用服务器，另有 {unavailable} 个已保存但当前不可用。",
      "noServersSelected": "没有勾选任何 MCP 服务器。这个工作区里的 MCP 工具、资源入口和服务器指令都会被隐藏。",
      "noEffectiveServers": "当前生效 0 个 MCP 服务器；另有 {count} 个已保存但当前不可用。生效范围为空时，MCP 工具和资源入口会被隐藏。",
      "serversLabel": "MCP 服务器",
      "serversEmpty": "当前配置没有可用的 MCP 服务器。请先在连接器 / 插件里添加或启用。",
      "selectAll": "全选",
      "clearAll": "清空全部",
      "statusConnected": "已连接 · {count} 个工具",
      "statusConfigured": "已配置",
      "statusConfiguredTools": "已配置 · {count} 个工具",
      "statusConnecting": "连接中…",
      "statusFailed": "连接失败",
      "statusWaitingAuth": "等待授权",
      "unavailableLabel": "已保存但当前不可用",
      "unavailableHint": "这些名字会保留在白名单里，服务器恢复后自动重新生效；不再需要可以移除。",
      "remove": "移除",
      "unsaved": "有未保存的更改",
      "discard": "放弃更改",
      "discardHint": "请先保存或放弃未保存的更改。",
      "onDemandNote": "已载入运行中会话的按需工具在更改后可能仍显示，但调用会被拦截。",
      "confirmResetTitle": "确认把这个工作区恢复为沿用全部 MCP？",
      "confirmResetNote": "这会删除白名单，所有可用 MCP 服务器会重新在这个工作区启用。",
      "confirmReset": "确认恢复为沿用全部",
      "cancel": "取消",
      "save": "保存",
      "saving": "保存中…",
      "saved": "已保存。从会话的下一个步骤开始生效。",
      "reset": "恢复为沿用全部",
      "resetDone": "已清除。这个工作区重新沿用全部 MCP。",
      "appliesNextStep": "从会话的下一个步骤开始生效。",
      "storeHint": "保存在 {file}",
      "menu.configure": "配置工作区 MCP",
      "close": "关闭",
      "loadingFailed": "读取配置失败：{error}",
      "requestFailed": "请求失败：{error}",
      "degradedTitle": "配置文件无法读取",
      "degradedNote": "插件已按空白名单启动，因此所有工作区当前沿用全部 MCP。",
      "degradedBackup": "无法读取的文件已备份到 {file}。"
    }

    // ── Host transport ─────────────────────────────────────────────────────

    function request(action, body, signal) {
      const isWrite = body !== undefined
      const headers = {}
      if (isWrite) {
        headers['content-type'] = 'application/json'
        headers['x-workspace-mcp'] = '1'
      }
      return fetch(`${ROUTE}/${action}`, {
        method: isWrite ? 'POST' : 'GET',
        headers: isWrite ? headers : undefined,
        body: isWrite ? JSON.stringify(body) : undefined,
        credentials: 'same-origin',
        ...(signal === undefined ? {} : { signal }),
      })
        .then(async response => {
          let envelope
          try {
            envelope = await response.json()
          } catch {
            throw new Error(`HTTP ${response.status}`)
          }
          if (!response.ok || envelope?.ok !== true) {
            throw new Error(envelope?.error ?? `HTTP ${response.status}`)
          }
          return envelope.value
        })
    }

    // ── Styles: only installed DSH theme tokens, so light and dark follow the host ──

    const CSS = `
.wm-root { display: flex; flex-direction: column; gap: 16px; min-width: 0; color: var(--dsw-alias-label-primary); }
.wm-root, .wm-root * { box-sizing: border-box; }
.wm-head { display: flex; flex-direction: column; gap: 6px; }
.wm-title { margin: 0; font-size: 18px; line-height: 28px; font-weight: 500; color: var(--dsw-alias-label-primary); }
.wm-intro { margin: 0; font-size: 13px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wm-note { margin: 0; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wm-row { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wm-pick { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; padding: 10px 12px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); }
.wm-label { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.wm-select { box-sizing: border-box; min-width: 0; max-width: 100%; padding: 7px 9px; font-size: 13px;
  color: var(--dsw-alias-label-primary); background: var(--dsw-alias-bg-base);
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 6px; font-family: inherit; }
.wm-select:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px; }
.wm-select:disabled { opacity: .65; cursor: default; }
.wm-banner { display: flex; flex-direction: column; gap: 8px; padding: 10px 12px;
  border-radius: 8px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-layer-2); }
.wm-banner[data-state="custom"] { border-color: var(--dsw-alias-brand-primary); }
.wm-banner-title { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.wm-banner-note { font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wm-modes { display: inline-flex; align-items: center; gap: 2px; padding: 2px; align-self: flex-start;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-base); }
.wm-mode { appearance: none; border: 0; cursor: pointer; padding: 5px 10px; font-size: 12px;
  border-radius: 5px; background: transparent; color: var(--dsw-alias-label-secondary); font-family: inherit; }
.wm-mode:hover { color: var(--dsw-alias-label-primary); }
.wm-mode[data-active="true"] { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-weight: 600; }
.wm-mode:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.wm-mode:disabled { opacity: .55; cursor: default; }
.wm-panel { display: flex; flex-direction: column; gap: 10px; min-width: 0; padding: 14px;
  border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.wm-panel-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.wm-servers { display: flex; flex-direction: column; gap: 6px; }
.wm-server { display: flex; align-items: flex-start; gap: 9px; min-width: 0; padding: 9px 10px; cursor: pointer;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-base); }
.wm-server[data-disabled="true"] { cursor: default; opacity: .72; }
.wm-server input { margin: 2px 0 0; width: 15px; height: 15px; flex: 0 0 auto;
  accent-color: var(--dsw-alias-brand-primary); cursor: pointer; }
.wm-server input:disabled { cursor: default; }
.wm-server-main { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.wm-server-name { font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.wm-server-meta { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.wm-empty { padding: 12px; font-size: 13px; color: var(--dsw-alias-label-secondary);
  border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; }
.wm-chips { display: flex; flex-wrap: wrap; gap: 6px; }
.wm-chip { display: inline-flex; align-items: center; gap: 6px; max-width: 100%; padding: 3px 8px; font-size: 12px;
  border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-layer-2);
  color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.wm-chip-x { appearance: none; border: 0; background: transparent; cursor: pointer; padding: 2px 5px; margin: -2px -3px -2px 0;
  font-size: 14px; line-height: 1; border-radius: 4px; color: var(--dsw-alias-label-secondary); }
.wm-chip-x:hover { color: var(--dsw-alias-state-error-primary); }
.wm-chip-x:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.wm-chip-x:disabled { opacity: .5; cursor: default; }
.wm-btn { appearance: none; cursor: pointer; min-height: 32px; padding: 6px 12px; font-size: 13px; border-radius: 6px;
  border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-1);
  color: var(--dsw-alias-label-primary); font-family: inherit; }
.wm-btn:hover { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-border-l2); }
.wm-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.wm-btn:disabled { opacity: .5; cursor: default; }
.wm-btn-primary { background: var(--dsw-alias-label-primary); color: var(--dsw-alias-bg-base); border-color: var(--dsw-alias-label-primary); }
.wm-btn-primary:hover { background: color-mix(in srgb, var(--dsw-alias-label-primary) 86%, var(--dsw-alias-bg-base)); border-color: color-mix(in srgb, var(--dsw-alias-label-primary) 86%, var(--dsw-alias-bg-base)); }
.wm-btn-danger { color: var(--dsw-alias-state-error-primary); border-color: color-mix(in srgb, var(--dsw-alias-state-error-primary) 35%, var(--dsw-alias-border-l1)); }
.wm-btn-danger:hover { background: color-mix(in srgb, var(--dsw-alias-state-error-primary) 10%, var(--dsw-alias-bg-layer-1)); }
.wm-btn-small { min-height: 26px; padding: 3px 8px; font-size: 12px; }
.wm-footer { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; }
.wm-status { font-size: 12px; overflow-wrap: anywhere; }
.wm-status[data-kind="ok"] { color: var(--dsw-alias-state-success-primary); }
.wm-status[data-kind="error"] { color: var(--dsw-alias-state-error-primary); }
.wm-backdrop { position: fixed; inset: 0; z-index: 60; display: flex; align-items: center;
  justify-content: center; padding: 24px; background: color-mix(in srgb, var(--dsw-alias-label-primary) 32%, transparent); }
.wm-dialog { box-sizing: border-box; width: min(720px, 100%); max-height: 100%; overflow: auto;
  padding: 18px; border-radius: 12px; border: 1px solid var(--dsw-alias-border-l2);
  background: var(--dsw-alias-bg-overlay); box-shadow: 0 18px 48px color-mix(in srgb, var(--dsw-alias-label-primary) 22%, transparent); }
.wm-dialog:focus { outline: none; }
@media (max-width: 480px) {
  .wm-backdrop { padding: 12px; }
  .wm-dialog { padding: 14px; }
}
`

    // ── Small helpers ──────────────────────────────────────────────────────

    function unique(values) {
      return [...new Set(values)]
    }

    function draftFromRecord(record) {
      if (record === undefined || record === null || !Array.isArray(record.enabled)) {
        return { custom: false, enabled: [], customInitialized: false }
      }
      return {
        custom: true,
        enabled: unique(record.enabled.filter(name => typeof name === 'string')),
        customInitialized: true,
      }
    }

    function sameSet(a, b) {
      if (a.size !== b.size) return false
      for (const value of a) if (!b.has(value)) return false
      return true
    }

    function statusText(t, server) {
      const status = server?.status
      const count = typeof server?.toolCount === 'number' ? server.toolCount : 0
      if (status === 'connected') return t('statusConnected', { count })
      if (status === 'connecting' || status === 'reconnecting') return t('statusConnecting')
      if (status === 'failed') return t('statusFailed')
      if (status === 'waiting-authorization' || status === 'waiting-credentials') return t('statusWaitingAuth')
      return count > 0 ? t('statusConfiguredTools', { count }) : t('statusConfigured')
    }

    // ── Main section ───────────────────────────────────────────────────────

    /**
     * @param props.lockedPath - the Workspace a context-menu entry was opened on;
     *   when set, the picker is replaced by that one directory.
     * @param props.lockedTitle - the Workspace title when the Host supplied one.
     * @param props.onDismiss - closes the dialog the entry opened; absent in the
     *   Settings section, where the Settings shell owns visibility.
     * @param props.onDirtyChange - lets the dialog guard Escape/backdrop close.
     */
    function WorkspaceMcpSection({ t, lockedPath, lockedTitle, onDismiss, onDirtyChange, titleId }) {
      const [state, setState] = useState({ status: 'loading' })
      const [selected, setSelected] = useState(lockedPath ?? '')
      const [draft, setDraft] = useState({ custom: false, enabled: [], customInitialized: false })
      const [saving, setSaving] = useState(false)
      const [status, setStatus] = useState(null)
      const [confirmReset, setConfirmReset] = useState(false)
      const [reload, setReload] = useState(0)

      useEffect(() => {
        let current = true
        request('read', undefined)
          .then(value => { if (current) setState({ status: 'ready', value }) })
          .catch(error => {
            if (current) setState({ status: 'error', error: String(error?.message ?? error) })
          })
        return () => { current = false }
      }, [reload])

      const value = state.status === 'ready' ? state.value : undefined
      const servers = useMemo(() => Array.isArray(value?.servers) ? value.servers : [], [value])
      const knownNames = useMemo(() => servers.map(server => server.name), [servers])
      const knownSet = useMemo(() => new Set(knownNames), [knownNames])

      const candidates = useMemo(() => {
        if (value === undefined) return []
        const seen = new Map()
        for (const workspace of value.knownWorkspaces ?? []) {
          if (typeof workspace?.path === 'string' && workspace.path !== '') {
            seen.set(workspace.path, workspace.title ?? workspace.path)
          }
        }
        for (const path of Object.keys(value.workspaces ?? {})) {
          if (!seen.has(path)) seen.set(path, path)
        }
        // A context-menu entry can name a Workspace the Host list does not carry
        // yet (a brand-new one); it must still be selectable and saved against.
        if (lockedPath !== undefined && lockedPath !== '' && !seen.has(lockedPath)) {
          seen.set(lockedPath, lockedTitle || lockedPath)
        }
        return [...seen.entries()].map(([path, title]) => ({ path, title }))
      }, [value, lockedPath, lockedTitle])

      // Pick a sensible first workspace once the page loads.
      useEffect(() => {
        if (selected !== '' || candidates.length === 0) return
        setSelected(candidates[0].path)
      }, [candidates, selected])

      // Load the selected workspace's record into the editable copy.
      useEffect(() => {
        if (value === undefined || selected === '') return
        setDraft(draftFromRecord(value.workspaces?.[selected]))
        setConfirmReset(false)
      }, [value, selected])

      const savedRecord = value?.workspaces?.[selected]
      const savedCustom = savedRecord !== undefined && savedRecord !== null
      const savedSet = useMemo(() => new Set(Array.isArray(savedRecord?.enabled) ? savedRecord.enabled : []), [savedRecord])
      const draftSet = useMemo(() => new Set(draft.enabled), [draft.enabled])
      const dirty = savedCustom !== draft.custom || (draft.custom && !sameSet(savedSet, draftSet))
      const selectedCount = draft.custom ? knownNames.filter(name => draftSet.has(name)).length : servers.length
      const unavailable = draft.custom ? draft.enabled.filter(name => !knownSet.has(name)) : []

      useEffect(() => {
        onDirtyChange?.(dirty)
      }, [dirty, onDirtyChange])

      const update = useCallback(next => {
        setDraft(next)
        setConfirmReset(false)
        setStatus(null)
      }, [])

      const setMode = custom => {
        if (custom === draft.custom || saving) return
        setStatus(null)
        setConfirmReset(false)
        setDraft(custom
          ? {
            custom: true,
            enabled: draft.customInitialized ? draft.enabled : [...knownNames],
            customInitialized: true,
          }
          : { custom: false, enabled: draft.enabled, customInitialized: draft.customInitialized })
      }

      const toggleServer = name => {
        if (!draft.custom || saving) return
        const next = new Set(draft.enabled)
        if (next.has(name)) next.delete(name)
        else next.add(name)
        update({ custom: true, enabled: [...next], customInitialized: true })
      }

      const selectAll = () => {
        if (saving) return
        update({
          custom: true,
          enabled: unique([...knownNames, ...draft.enabled.filter(name => !knownSet.has(name))]),
          customInitialized: true,
        })
      }

      const clearAll = () => {
        if (saving) return
        update({ custom: true, enabled: [], customInitialized: true })
      }

      const removeUnavailable = name => {
        if (saving) return
        update({
          custom: true,
          enabled: draft.enabled.filter(entry => entry !== name),
          customInitialized: true,
        })
      }

      const discardChanges = () => {
        if (saving) return
        setDraft(draftFromRecord(savedRecord))
        setConfirmReset(false)
        setStatus(null)
      }

      const save = () => {
        if (selected === '' || saving) return
        setSaving(true)
        setConfirmReset(false)
        setStatus(null)
        const action = draft.custom ? 'write' : 'reset'
        const body = draft.custom ? { workspace: selected, scope: { enabled: draft.enabled } } : { workspace: selected }
        request(action, body)
          .then(next => {
            setState({ status: 'ready', value: next })
            setDraft(draftFromRecord(next.workspaces?.[selected]))
            setStatus({ kind: 'ok', text: action === 'write' ? t('saved') : t('resetDone') })
          })
          .catch(error => {
            setStatus({ kind: 'error', text: t('requestFailed', { error: String(error?.message ?? error) }) })
          })
          .then(() => { setSaving(false) })
      }

      const reset = () => {
        if (selected === '' || saving) return
        setSaving(true)
        setConfirmReset(false)
        setStatus(null)
        request('reset', { workspace: selected })
          .then(next => {
            setState({ status: 'ready', value: next })
            setDraft(draftFromRecord(next.workspaces?.[selected]))
            setStatus({ kind: 'ok', text: t('resetDone') })
          })
          .catch(error => {
            setStatus({ kind: 'error', text: t('requestFailed', { error: String(error?.message ?? error) }) })
          })
          .then(() => { setSaving(false) })
      }

      const styles = h('style', { key: 'styles' }, CSS)
      const heading = h('h2', { className: 'wm-title', id: titleId }, t('title'))
      const closeButton = onDismiss === undefined ? null : h('button', {
        className: 'wm-btn', type: 'button', onClick: onDismiss, 'aria-label': t('close'),
        disabled: dirty || saving, title: dirty ? t('discardHint') : undefined, autoFocus: true,
      }, t('close'))

      if (state.status === 'loading') {
        return h(React.Fragment, null, styles,
          h('div', { className: 'wm-root' },
            h('div', { className: 'wm-head' },
              h('div', { className: 'wm-row', style: { justifyContent: 'space-between' } }, heading, closeButton)),
            h('p', { className: 'wm-note', role: 'status', 'aria-live': 'polite' }, t('loading'))))
      }
      if (state.status === 'error') {
        return h(React.Fragment, null, styles,
          h('div', { className: 'wm-root' },
            h('div', { className: 'wm-head' },
              h('div', { className: 'wm-row', style: { justifyContent: 'space-between' } }, heading, closeButton)),
            h('p', { className: 'wm-status', role: 'alert', 'data-kind': 'error' },
              t('loadingFailed', { error: state.error })),
            h('button', {
              className: 'wm-btn', type: 'button',
              onClick: () => { setState({ status: 'loading' }); setReload(reload + 1) },
            }, t('retry'))))
      }

      const modeInherit = !draft.custom
      const modeCustom = draft.custom
      const bannerNote = modeInherit
        ? t('inheritingNote')
        : selectedCount === 0
          ? (unavailable.length > 0
            ? t('noEffectiveServers', { count: unavailable.length })
            : t('noServersSelected'))
          : (unavailable.length > 0
            ? t('customNoteUnavailable', {
              count: selectedCount,
              total: servers.length,
              unavailable: unavailable.length,
            })
            : t('customNote', { count: selectedCount, total: servers.length }))
      const lockedLabel = lockedPath !== undefined && lockedPath !== ''
        ? (lockedTitle !== undefined && lockedTitle !== '' && lockedTitle !== lockedPath
          ? `${lockedTitle} — ${lockedPath}`
          : lockedPath)
        : ''

      return h(React.Fragment, null, styles,
        h('div', { className: 'wm-root' },
          h('div', { className: 'wm-head' },
            h('div', { className: 'wm-row', style: { justifyContent: 'space-between' } }, heading, closeButton),
            h('p', { className: 'wm-intro' }, t('intro'))),

          h('div', { className: 'wm-pick' },
            h('span', { className: 'wm-label' }, t('workspace')),
            lockedPath !== undefined && lockedPath !== ''
              ? h('span', { className: 'wm-server-name', style: { flex: '1 1 auto' } }, lockedLabel)
              : candidates.length === 0
                ? h('span', { className: 'wm-note' }, t('noWorkspaces'))
                : h('select', {
                  className: 'wm-select', style: { flex: '1 1 280px' },
                  value: selected,
                  'aria-label': t('workspace'),
                  disabled: dirty || saving,
                  title: dirty ? t('discardHint') : undefined,
                  onChange: event => { setSelected(event.target.value); setStatus(null); setConfirmReset(false) },
                }, candidates.map(workspace => h('option', { key: workspace.path, value: workspace.path },
                  (value?.workspaces?.[workspace.path] !== undefined
                    ? `[${t('configuredMark')}] `
                    : '')
                    + `${workspace.title} — ${workspace.path}`)))),

          value?.degraded === undefined || value?.degraded === null
            ? null
            : h('div', { className: 'wm-banner', 'data-state': 'custom', role: 'alert' },
              h('span', { className: 'wm-banner-title' }, t('degradedTitle')),
              h('span', { className: 'wm-banner-note' },
                t('degradedNote')
                + (typeof value.degraded.backupFile === 'string' && value.degraded.backupFile !== ''
                  ? ' ' + t('degradedBackup', { file: value.degraded.backupFile })
                  : ''))),

          candidates.length === 0 ? null : h(React.Fragment, null,
            h('div', { className: 'wm-banner', 'data-state': draft.custom ? 'custom' : 'inherit' },
              h('span', { className: 'wm-banner-title' },
                draft.custom ? t('customTitle') : t('inheritingTitle')),
              h('span', { className: 'wm-banner-note' }, bannerNote),
              h('div', { className: 'wm-modes', role: 'group', 'aria-label': t('modeLabel') },
                h('button', {
                  className: 'wm-mode', type: 'button',
                  'data-active': modeInherit ? 'true' : undefined,
                  'aria-pressed': modeInherit,
                  disabled: saving,
                  onClick: () => { setMode(false) },
                }, t('modeInherit')),
                h('button', {
                  className: 'wm-mode', type: 'button',
                  'data-active': modeCustom ? 'true' : undefined,
                  'aria-pressed': modeCustom,
                  disabled: saving,
                  onClick: () => { setMode(true) },
                }, t('modeCustom')))),

            h('div', { className: 'wm-panel' },
              h('div', { className: 'wm-panel-head' },
                h('span', { className: 'wm-label' }, t('serversLabel')),
                draft.custom && servers.length > 0
                  ? h('div', { className: 'wm-row' },
                    h('button', {
                      className: 'wm-btn wm-btn-small', type: 'button', onClick: selectAll, disabled: saving,
                    }, t('selectAll')),
                    h('button', {
                      className: 'wm-btn wm-btn-small', type: 'button', onClick: clearAll, disabled: saving,
                    }, t('clearAll')))
                  : null),
              servers.length === 0
                ? h('div', { className: 'wm-empty' }, t('serversEmpty'))
                : h('div', { className: 'wm-servers', role: 'group', 'aria-label': t('serversLabel') },
                  servers.map(server => {
                    const checked = draft.custom ? draftSet.has(server.name) : true
                    return h('label', {
                      key: server.name,
                      className: 'wm-server',
                      'data-disabled': draft.custom ? undefined : 'true',
                    },
                    h('input', {
                      type: 'checkbox', checked,
                      disabled: !draft.custom || saving,
                      onChange: () => { toggleServer(server.name) },
                    }),
                    h('span', { className: 'wm-server-main' },
                      h('span', { className: 'wm-server-name' }, server.name),
                      h('span', { className: 'wm-server-meta' }, statusText(t, server))))
                  })),

              unavailable.length === 0 ? null : h('div', { className: 'wm-panel', style: { padding: '10px', gap: '6px' } },
                h('span', { className: 'wm-label' }, t('unavailableLabel')),
                h('p', { className: 'wm-note' }, t('unavailableHint')),
                h('div', { className: 'wm-chips' },
                  unavailable.map(name => h('span', { key: name, className: 'wm-chip' },
                    name,
                    h('button', {
                      className: 'wm-chip-x', type: 'button',
                      'aria-label': `${t('remove')} ${name}`,
                      disabled: saving,
                      onClick: () => { removeUnavailable(name) },
                    }, '×')))))),

            confirmReset
              ? h('div', { className: 'wm-banner', 'data-state': 'custom', role: 'group', 'aria-label': t('confirmResetTitle') },
                h('span', { className: 'wm-banner-title' }, t('confirmResetTitle')),
                h('span', { className: 'wm-banner-note' }, t('confirmResetNote')),
                h('div', { className: 'wm-row' },
                  h('button', {
                    className: 'wm-btn wm-btn-danger', type: 'button', onClick: reset, disabled: saving,
                  }, t('confirmReset')),
                  h('button', {
                    className: 'wm-btn', type: 'button', onClick: () => { setConfirmReset(false) }, disabled: saving,
                  }, t('cancel'))))
              : null,

            h('div', { className: 'wm-footer' },
              h('button', {
                className: 'wm-btn wm-btn-primary', type: 'button',
                onClick: save, disabled: saving || !dirty || selected === '',
              }, saving ? t('saving') : t('save')),
              savedCustom
                ? h('button', {
                  className: 'wm-btn', type: 'button', onClick: () => { setConfirmReset(true); setStatus(null) },
                  disabled: saving || confirmReset,
                }, t('reset'))
                : null,
              dirty
                ? h('button', {
                  className: 'wm-btn', type: 'button', onClick: discardChanges, disabled: saving,
                }, t('discard'))
                : null,
              h('span', { className: 'wm-note', role: 'status', 'aria-live': 'polite' },
                dirty ? t('unsaved') : ''),
              status === null
                ? null
                : h('span', {
                  className: 'wm-status',
                  'data-kind': status.kind,
                  role: status.kind === 'error' ? 'alert' : 'status',
                  'aria-live': status.kind === 'error' ? 'assertive' : 'polite',
                }, status.text)),

            h('p', { className: 'wm-note' }, t('onDemandNote')),
            h('p', { className: 'wm-note' }, t('storeHint', { file: value?.storeFile ?? '' }))),
        ))
    }

    return {
      inject: ['slots', 'locale', 'contextMenus', 'layout'],
      __locales: { en: EN, zh: ZH },
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { en: EN, zh: ZH }), 'workspace-mcp: dictionaries')
        const t = ctx.locale.bind(NS)
        const layout = ctx.layout

        function Section(props) {
          return h(WorkspaceMcpSection, { ...props, t, titleId: 'workspace-mcp-section-title' })
        }

        ctx.effect(() => ctx.slots.inject('settings.section', () => ctx.slots.register({
          name: 'settings.section',
          id: 'workspace-mcp',
          order: 41,
          label: () => t('nav'),
          locale: NS,
        }, Section)), 'workspace-mcp: settings section')

        // ── Entry point: the Workspace row's own context menu ──────────────
        const dialog = { open: false, path: '', title: '', closedDrawer: false, returnFocus: null }
        const listeners = new Set()
        const publish = () => { for (const listener of listeners) listener() }

        ctx.effect(() => ctx.contextMenus.register({
          id: 'workspace-mcp.configure',
          target: 'workspace',
          // Before Archive sessions (250) and Delete (300), after open actions.
          order: 240,
          resolve: target => [{
            id: 'configure',
            label: t('menu.configure'),
            icon: { key: 'workspace-mcp.toggle' },
            run: () => {
              dialog.returnFocus = typeof document !== 'undefined' ? document.activeElement : null
              const narrow = typeof window !== 'undefined' && window.innerWidth < 768
              if (narrow && typeof layout?.toggleSidebar === 'function') {
                try {
                  layout.toggleSidebar()
                  dialog.closedDrawer = true
                } catch {
                  dialog.closedDrawer = false
                }
              } else {
                dialog.closedDrawer = false
              }
              dialog.open = true
              dialog.path = target.path
              dialog.title = typeof target.displayTitle === 'string'
                ? target.displayTitle
                : (typeof target.title === 'string' ? target.title : '')
              publish()
            },
          }],
        }), 'workspace-mcp: workspace menu entry')

        function ToggleGlyph() {
          return h('svg', {
            viewBox: '0 0 16 16', width: 16, height: 16, 'aria-hidden': true, style: { display: 'block' },
          },
          h('rect', {
            x: 1.8, y: 4.6, width: 12.4, height: 6.8, rx: 3.4,
            fill: 'none', stroke: 'currentColor', strokeWidth: 1.3,
          }),
          h('circle', { cx: 10.4, cy: 8, r: 2.1, fill: 'currentColor' }))
        }

        ctx.effect(() => ctx.slots.inject('contextMenu.icon', () => ctx.slots.register({
          name: 'contextMenu.icon', key: 'workspace-mcp.toggle',
        }, ToggleGlyph)), 'workspace-mcp: menu glyph')

        function Dialog() {
          const [snapshot, setSnapshot] = useState(() => ({ ...dialog }))
          const [dirty, setDirty] = useState(false)
          const dialogRef = useRef(null)

          useEffect(() => {
            const listener = () => { setSnapshot({ ...dialog }) }
            listeners.add(listener)
            return () => { listeners.delete(listener) }
          }, [])

          const dismiss = () => {
            if (dirty) return
            dialog.open = false
            const restoreDrawer = dialog.closedDrawer
            dialog.closedDrawer = false
            if (restoreDrawer && typeof layout?.toggleSidebar === 'function') {
              try { layout.toggleSidebar() } catch { /* layout may be gone while closing */ }
            }
            const returnFocus = dialog.returnFocus
            dialog.returnFocus = null
            setDirty(false)
            publish()
            if (returnFocus !== null && typeof returnFocus?.focus === 'function') {
              setTimeout(() => {
                if (returnFocus.isConnected !== false) returnFocus.focus()
              }, 0)
            }
          }

          // Escape closes only when clean; Tab cycles inside the dialog.
          useEffect(() => {
            if (!snapshot.open) return undefined
            const onKey = event => {
              if (event.key === 'Escape') {
                event.preventDefault()
                if (!dirty) dismiss()
                return
              }
              if (event.key !== 'Tab') return
              const root = dialogRef.current
              if (root === null) return
              const focusable = [...root.querySelectorAll(
                'button:not(:disabled), select:not(:disabled), input:not(:disabled), [tabindex]:not([tabindex="-1"])',
              )].filter(element => element.offsetParent !== null || element === document.activeElement)
              if (focusable.length === 0) {
                event.preventDefault()
                return
              }
              const first = focusable[0]
              const last = focusable[focusable.length - 1]
              const active = document.activeElement
              if (event.shiftKey && (active === first || !root.contains(active))) {
                event.preventDefault()
                last.focus()
              } else if (!event.shiftKey && (active === last || !root.contains(active))) {
                event.preventDefault()
                first.focus()
              }
            }
            window.addEventListener('keydown', onKey)
            return () => { window.removeEventListener('keydown', onKey) }
          }, [snapshot.open, dirty])

          if (!snapshot.open) return null
          return h('div', {
            className: 'wm-backdrop',
            onMouseDown: event => { if (event.target === event.currentTarget) dismiss() },
          }, h('div', {
            className: 'wm-dialog',
            ref: dialogRef,
            role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'workspace-mcp-dialog-title',
            tabIndex: -1,
          },
          h(WorkspaceMcpSection, {
            t,
            lockedPath: snapshot.path,
            lockedTitle: snapshot.title,
            titleId: 'workspace-mcp-dialog-title',
            onDismiss: dismiss,
            onDirtyChange: setDirty,
          })))
        }

        ctx.effect(() => ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay', id: 'workspace-mcp-dialog', order: 21, locale: NS,
        }, Dialog)), 'workspace-mcp: dialog overlay')
      },
    }
  },
})
