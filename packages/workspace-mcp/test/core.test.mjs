import test from 'node:test'
import assert from 'node:assert/strict'
import {
  RESOURCE_TOOLS,
  computeWorkspacePlan,
  emptyState,
  matchingServersForMcpTool,
  normalizeWorkspacePath,
  normalizeState,
  parseScopeInput,
  resourcePromptText,
  serverOfMcpTool,
  serversFromConfigRows,
  serversFromTools,
  toolNamesForServer,
} from '../lib/core.js'

test('normalizeState keeps absent vs empty records and drops malformed entries', () => {
  assert.deepEqual(normalizeState(null), emptyState())
  const state = normalizeState({
    workspaces: {
      '/work/a': { enabled: ['ahub', 'ahub', 'bad name', 'yunmou'] },
      '/work/empty': { enabled: [] },
      '/work/bad': { enabled: 'ahub' },
      '/work/none': {},
      '': { enabled: ['ahub'] },
    },
  })
  assert.deepEqual(state.workspaces['/work/a'], { enabled: ['ahub', 'yunmou'] })
  assert.deepEqual(state.workspaces['/work/empty'], { enabled: [] })
  assert.equal(Object.hasOwn(state.workspaces, '/work/bad'), false)
  assert.equal(Object.hasOwn(state.workspaces, '/work/none'), false)
  assert.equal(Object.hasOwn(state.workspaces, ''), false)
  assert.equal(Object.hasOwn(state.workspaces, 'relative/path'), false)
  const polluted = normalizeState(JSON.parse('{"workspaces":{"__proto__":{"enabled":[]},"constructor":{"enabled":[]},"/work/../work/a":{"enabled":["ahub"]}}}'))
  assert.deepEqual(Object.keys(polluted.workspaces), ['/work/a'])
  assert.deepEqual(polluted.workspaces['/work/a'], { enabled: ['ahub'] })
})

test('normalizeWorkspacePath rejects relative and prototype keys and normalizes traversal', () => {
  assert.equal(normalizeWorkspacePath('/work/a/'), '/work/a')
  assert.equal(normalizeWorkspacePath('/work/x/../a'), '/work/a')
  assert.equal(normalizeWorkspacePath('relative/path'), undefined)
  assert.equal(normalizeWorkspacePath('__proto__'), undefined)
  assert.equal(normalizeWorkspacePath(''), undefined)
  assert.equal(normalizeWorkspacePath('x'.repeat(5000)), undefined)
})

test('parseScopeInput validates server names and deduplicates', () => {
  assert.deepEqual(parseScopeInput({ enabled: ['ahub', 'loom-inner', 'ahub'] }), {
    ok: true, value: { enabled: ['ahub', 'loom-inner'] },
  })
  assert.equal(parseScopeInput({ enabled: [] }).ok, true)
  assert.equal(parseScopeInput({ enabled: ['bad name'] }).ok, false)
  assert.equal(parseScopeInput({ enabled: 'ahub' }).ok, false)
  assert.equal(parseScopeInput({}).ok, false)
})

test('serversFromConfigRows finds static, server-row and manager-dictionary servers', () => {
  const rows = [
    { entry: { options: { name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'ahub' } } } },
    { entry: { options: { name: '@deepseek-ai/dsh-mcp-manager/server', config: { serverName: 'loom-inner' } } } },
    { entry: { options: { name: '@deepseek-ai/dsh-mcp-manager', config: { servers: { yunmou: {}, nhub: {} } } } } },
    { entry: { options: { name: '@deepseek-ai/dsh-mcp-client', config: { serverName: 'bad name' } } } },
    { entry: { options: { name: 'other', config: { serverName: 'ignored' } } } },
  ]
  assert.deepEqual(serversFromConfigRows(rows).sort(), ['ahub', 'loom-inner', 'nhub', 'yunmou'])
})

test('MCP tool ownership handles server names containing double underscores', () => {
  assert.deepEqual(serversFromTools([
    'mcp__ahub__list',
    'mcp__loom-inner__mysql_query',
    'mcp__yunmou__yunmou_query',
    'read_file',
    'mcp__no-second-separator',
  ]).sort(), ['ahub', 'loom-inner', 'yunmou'])
  assert.equal(serverOfMcpTool('mcp__a__b__tool', ['a__b']), 'a__b')
  assert.equal(serverOfMcpTool('mcp__ahub__list', ['ahub']), 'ahub')
  assert.equal(serverOfMcpTool('read_file', ['ahub']), undefined)
  assert.deepEqual(toolNamesForServer([
    'mcp__a__b__one', 'mcp__a__b__two', 'mcp__a__other', 'read_file',
  ], 'a__b'), ['mcp__a__b__one', 'mcp__a__b__two'])
  assert.deepEqual(matchingServersForMcpTool('mcp__a__b__tool', ['a', 'a__b']), ['a', 'a__b'])
  assert.deepEqual(matchingServersForMcpTool('mcp__ahub__list', ['ahub']), ['ahub'])
  assert.deepEqual(matchingServersForMcpTool('mcp__ahub__list', []), ['ahub'])
  assert.deepEqual(matchingServersForMcpTool('read_file', ['ahub']), [])
})

test('an unconfigured workspace inherits everything without restrictions', () => {
  const plan = computeWorkspacePlan({
    record: undefined,
    servers: ['ahub', 'yunmou'],
    toolNames: ['mcp__ahub__list', 'mcp__yunmou__query', ...RESOURCE_TOOLS],
  })
  assert.equal(plan.mode, 'inherit')
  assert.equal(plan.allowServers, null)
  assert.deepEqual(plan.deniedTools, [])
  assert.equal(plan.resourceToolsHidden, false)
  assert.equal(plan.resourcePrompt, '')
})

test('a custom allowlist denies disabled servers, loaders and resource calls', () => {
  const toolNames = [
    'mcp__ahub__list', 'mcp__yunmou__query', 'mcp__loom-inner__pg_query',
    'mcp__yunmou__load_tools', ...RESOURCE_TOOLS,
  ]
  const plan = computeWorkspacePlan({
    record: { enabled: ['ahub'] },
    servers: ['ahub', 'yunmou', 'loom-inner'],
    toolNames,
  })
  assert.equal(plan.mode, 'custom')
  assert.deepEqual(plan.allowServers, ['ahub'])
  assert.deepEqual(plan.effectiveServers, ['ahub'])
  assert.deepEqual(plan.disabledServers, ['loom-inner', 'yunmou'])
  assert.ok(plan.deniedTools.includes('mcp__yunmou__query'))
  assert.ok(plan.deniedTools.includes('mcp__yunmou__load_tools'))
  assert.ok(plan.deniedTools.includes('mcp__loom-inner__pg_query'))
  assert.equal(plan.deniedTools.includes('mcp__ahub__list'), false)
  assert.equal(plan.deniedTools.includes('run_code'), false)
  assert.equal(plan.resourceToolsHidden, false)
  assert.equal(plan.resourcePrompt, resourcePromptText(['ahub']))
})

test('an empty allowlist hides every MCP tool and the shared resource tools', () => {
  const plan = computeWorkspacePlan({
    record: { enabled: [] },
    servers: ['ahub'],
    toolNames: ['mcp__ahub__list', 'mcp__ahub__load_tools', ...RESOURCE_TOOLS, 'read_file'],
  })
  assert.equal(plan.resourceToolsHidden, true)
  assert.equal(plan.resourcePrompt, '')
  for (const name of ['mcp__ahub__list', 'mcp__ahub__load_tools', ...RESOURCE_TOOLS]) {
    assert.ok(plan.deniedTools.includes(name), name)
  }
  assert.equal(plan.deniedTools.includes('read_file'), false)
})

test('unknown saved server names stay allowed in config but do not count as effective', () => {
  const plan = computeWorkspacePlan({
    record: { enabled: ['ghost'] },
    servers: ['ahub'],
    toolNames: ['mcp__ahub__list', 'mcp__ghost__ping', ...RESOURCE_TOOLS],
  })
  assert.deepEqual(plan.allowServers, ['ghost'])
  assert.deepEqual(plan.effectiveServers, [])
  assert.equal(plan.resourceToolsHidden, true)
  assert.ok(plan.deniedTools.includes('mcp__ahub__list'))
  assert.equal(plan.deniedTools.includes('mcp__ghost__ping'), false)
})

test('on-demand loader and normalized public names are denied by prefix', () => {
  const normalized = 'mcp__foo__some_tool_name_that_is_long_0123456789abcdef'
  const plan = computeWorkspacePlan({
    record: { enabled: [] },
    servers: ['foo'],
    toolNames: ['mcp__foo__load_tools', normalized],
  })
  assert.ok(plan.deniedTools.includes('mcp__foo__load_tools'))
  assert.ok(plan.deniedTools.includes(normalized))
})

test('resourcePromptText mirrors the host section text', () => {
  assert.equal(resourcePromptText([]), '')
  assert.equal(resourcePromptText(['b', 'a', 'a']),
    '## MCP resource servers\n\n'
    + 'Use list_mcp_resources, list_mcp_resource_templates, or read_mcp_resource with one of these names '
    + 'as the server argument: ["a","b"].')
})
