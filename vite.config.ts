import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  base: './',
  test: { exclude: [...configDefaults.exclude, 'tmp/**'] },
  resolve: { dedupe: ['three'] },
  // The compat distribution initializes its embedded WASM via await RAPIER.init().
  optimizeDeps: { exclude: ['@dimforge/rapier3d-compat'] },
  build: {
    target: 'es2022',
    // rapier3d-compat ships its binary inside a single JS module (~4.34 MB).
    chunkSizeWarningLimit: 4500,
    license: { fileName: 'dependency-licenses.md' },
    rolldownOptions: {
      output: {
        codeSplitting: {
          includeDependenciesRecursively: false,
          groups: [
            { name: 'campus-ui', test: /src[\\/]ui[\\/]/ },
            { name: 'bike-race', test: /src[\\/]gameplay[\\/](?:BikeRaceMode|BikeRaceCourse|SharedBikeMesh)\.ts$/ },
            { name: 'avatar-models', test: /src[\\/](?:avatar[\\/](?:AnimeCharacterBuilder|ThunderSpider|Jetpack|RightHandSocket|PleatedSkirt)|gameplay[\\/]geometry|core[\\/]Model)\.ts$/ },
            { name: 'three-addons', test: /node_modules[\\/]three[\\/]examples[\\/]/ },
            { name: 'interiors', test: /src[\\/](?:world[\\/](?:Interior[^\\/]*|Sanctuaries)|core[\\/]Monuments)\.ts$/ },
            { name: 'three-core', test: /node_modules[\\/]three[\\/]build[\\/]three\.core\.js/, priority: 10 },
            { name: 'three', test: /node_modules[\\/]three[\\/]build[\\/]/ },
            { name: 'rapier', test: /node_modules[\\/]@dimforge[\\/]rapier3d-compat[\\/]/ },
            { name: 'vrm', test: /node_modules[\\/]@pixiv[\\/]three-vrm[^\\/]*[\\/]/ },
          ],
        },
      },
    },
  },
  plugins: [{
    name: 'check-js-size',
    apply: 'build',
    generateBundle(_, bundle) {
      // Keep Vite's normal 500 kB notice for regular application chunks.
      for (const chunk of Object.values(bundle)) {
        if (chunk.type === 'chunk' && chunk.name !== 'rapier' && chunk.code.length > 500_000) {
          this.warn(chunk.fileName + ' exceeds 500 kB after minification.')
        }
      }
    },
  }],
})
