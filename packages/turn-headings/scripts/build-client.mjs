import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const out = join(root, 'dist')
const clientOut = join(root, 'client.js')

let build
try {
  ({ build } = await import('esbuild'))
} catch (error) {
  throw new Error('未找到 esbuild：请先在本仓库根目录执行 npm install（' + error.message + '）')
}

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

const client = `window.__ModuleLoader__.load({id:'dsh-turn-headings',factory(require){
const module={exports:{}},exports=module.exports;
const TURN_HEADINGS_CSS=${JSON.stringify(css)};
${js}
return module.exports;
}});`

await mkdir(out, { recursive: true })
await writeFile(clientOut, client)
console.log(`turn-headings · client built ${Math.round(Buffer.byteLength(client) / 1024)} KiB`)
