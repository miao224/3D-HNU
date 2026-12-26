import { defineConfig } from 'vite'

export default defineConfig({
  base: './',
  resolve: { dedupe: ['three'] },
  // The compat distribution initializes its embedded WASM via await RAPIER.init().
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
  build: {
    target: 'es2022',
    license: { fileName: 'dependency-licenses.md' },
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'three-core', test: /node_modules[\\/]three[\\/]build[\\/]three\.core\.js/, priority: 10 },
            { name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]/ },
            { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]rapier3d-compat[\\/]/ },
            { name: 'vrm', test: /node_modules[\\/]@pixiv[\\/]three-vrm[^\\/]*[\\/]/ },
          ],
        },
      },
    },
  },
})
