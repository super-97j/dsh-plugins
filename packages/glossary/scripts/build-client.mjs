import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = join(root, 'dist')
const clientOut = join(root, 'client.js')

const esbuildCandidates = [
  process.env.ESBUILD_MODULE,
  fileURLToPath(new URL('../node_modules/esbuild/lib/main.js', import.meta.url)),
  fileURLToPath(new URL('../../../node_modules/esbuild/lib/main.js', import.meta.url)),
].filter(Boolean)
let build
try {
  ({ build } = await import('esbuild'))
} catch {
  const esbuildPath = esbuildCandidates.find(candidate => existsSync(candidate))
  if (!esbuildPath) throw Error('未找到 esbuild：请先在 packages/glossary 目录执行 npm install')
  ;({ build } = await import(pathToFileURL(esbuildPath).href))
}

const nodePaths = [
  process.env.GLOSSARY_NODE_MODULES,
  fileURLToPath(new URL('../node_modules', import.meta.url)),
  fileURLToPath(new URL('../../../node_modules', import.meta.url)),
].filter(path => path && existsSync(path))

const bundle = await build({
  absWorkingDir: root,
  entryPoints: ['src/client/index.tsx'],
  bundle: true,
  format: 'cjs',
  jsx: 'transform',
  jsxFactory: 'React.createElement',
  jsxFragment: 'React.Fragment',
  platform: 'browser',
  target: 'es2022',
  inject: [join(root, 'src/client/react-runtime.ts')],
  define: { 'process.env.NODE_ENV': '"production"' },
  nodePaths,
  external: ['react', 'react-dom', 'react-dom/client'],
  minify: true,
  legalComments: 'none',
  outdir: out,
  write: false,
})

const sourceOf = extension => bundle.outputFiles.find(file => file.path.endsWith(extension))?.text
const js = sourceOf('.js')
const css = sourceOf('.css')
if (!js || !css) throw Error('客户端构建缺少 JS 或 CSS 产物')

const client = `window.__ModuleLoader__.load({id:'dsh-glossary',factory(require){
const module={exports:{}},exports=module.exports;
const GLOSSARY_CSS=${JSON.stringify(css)};
${js}
return module.exports;
}});`

await mkdir(out, { recursive: true })
await writeFile(clientOut, client)
console.log(`glossary · client built ${Math.round(Buffer.byteLength(client) / 1024)} KiB`)
