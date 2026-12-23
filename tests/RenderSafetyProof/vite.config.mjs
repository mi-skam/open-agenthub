import { fileURLToPath } from 'node:url'
import vue from '../../frontend/node_modules/@vitejs/plugin-vue/dist/index.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const frontend = fileURLToPath(new URL('../../frontend/', import.meta.url))

export default {
  root: here,
  plugins: [vue()],
  resolve: {
    alias: [
      // Only the components' relative imports of api.js are swapped; nothing else is faked.
      { find: /^(\.\.\/)+api\.js$/, replacement: here + 'fake-api.js' },
      { find: /^@xterm\/(.*)$/, replacement: frontend + 'node_modules/@xterm/$1' },
      { find: /^vue$/, replacement: frontend + 'node_modules/vue/dist/vue.esm-bundler.js' },
      { find: /^mermaid$/, replacement: frontend + 'node_modules/mermaid' }
    ]
  },
  server: { host: '0.0.0.0', port: Number(process.env.PORT || 5180), strictPort: true, fs: { allow: [here, frontend] } }
}
