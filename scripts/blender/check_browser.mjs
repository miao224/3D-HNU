/** Optional WebGL check. Run from the repo root after npm run build.
 * Use an installed Playwright or point HNU_PLAYWRIGHT_MODULE at its index.mjs.
 * All browser captures and diagnostic files stay under the ignored cache.
 */
import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { createServer, preview } from 'vite'

const module = process.env.HNU_PLAYWRIGHT_MODULE
const { chromium } = await import(module ? pathToFileURL(module).href : 'playwright')
const output = new URL('cache/renders/', import.meta.url)
await mkdir(output, { recursive: true })
const address = { host: '127.0.0.1', port: 0 }
const config = { base: '/hnu/', logLevel: 'error' }
const browser = await chromium.launch({
  headless: true, executablePath: process.env.HNU_CHROMIUM,
  args: ['--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
})
const viewport = { width: 1200, height: 690 }
const errors = []
const chunks = ['chunk_core_plaza.glb', 'chunk_yuelu_academy.glb', 'chunk_peach_lake_east.glb', 'chunk_south_engineering.glb']

function monitor(page) {
  page.setDefaultTimeout(30000)
  page.on('pageerror', e => errors.push(e.message))
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()) })
  page.on('requestfailed', request => errors.push(request.url()))
  page.on('response', r => { if (r.status() >= 400) errors.push(r.url()) })
}

async function deployed() {
  const server = await preview({ ...config, preview: address })
  try {
    const page = await browser.newPage({ viewport })
    monitor(page)
    const fetched = []
    page.on('response', r => {
      const path = new URL(r.url()).pathname
      if (path.endsWith('.glb') || path.endsWith('manifest.json')) fetched.push(path)
    })
    await page.goto(server.resolvedUrls.local[0])
    await page.waitForLoadState('networkidle')
    assert.deepEqual(fetched.filter(path => path.includes('/campus/')),
      ['manifest.json', ...chunks].map(file => '/hnu/assets/campus/' + file))
    assert.equal(await page.locator('[role="alert"]').count(), 0)
    assert.deepEqual(errors, [])
    await page.close()
    console.log('Production fetched all chunks in order under /hnu/')
  } finally {
    await server.close()
  }
}

async function campus() {
  const server = await createServer({ ...config, server: address })
  try {
    await server.listen()
    const page = await browser.newPage({ viewport })
    monitor(page)
    await page.goto(server.resolvedUrls.local[0] + 'scripts/blender/preview.html')
    await page.waitForFunction(() => window.qa)
    const { ids, events, imageSizes } = await page.evaluate(() => {
      const { ids, events, imageSizes } = window.qa
      return { ids, events, imageSizes }
    })
    assert(ids.length >= 5)
    assert.equal(events[0], 0)
    assert.equal(events.at(-1), 1)
    assert.deepEqual(events, [...events].sort((a, b) => a - b))
    assert(imageSizes.length > 0 && imageSizes.flat().every(x => x >= 1 && x <= 1024))
    console.log('Decoded WebP images', imageSizes.length, 'progress events', events.length)
    const capture = async name => page.screenshot({
      path: fileURLToPath(new URL(name + '.jpg', output)), type: 'jpeg', quality: 93,
    })
    const checks = [
      ...ids.map(id => [id]), ['dongfanghong_square', 'morning', 'low'],
      ['dongfanghong_square', 'sunset', 'medium'], ['dongfanghong_square', 'night', 'high'],
      ['red_hall', 'night', 'medium'], ['school_arch', 'morning', 'high', .14],
    ]
    for (const args of checks) {
      const stats = await page.evaluate(args => window.qa.render(...args), args)
      assert.equal(stats.gl, 0)
      assert(stats.triangles > 1000 && stats.calls > 4)
      await capture(args.join('_'))
      console.log(stats.id, stats.tod, stats.tier, stats.calls, 'calls', stats.triangles, 'triangles')
    }
    const props = await page.evaluate(() => window.qa.renderProps())
    assert.equal(props.gl, 0)
    assert(props.triangles > 10000)
    await capture('props')
    await page.setViewportSize({ width: 390, height: 844 })
    const mobile = await page.evaluate(() => window.qa.render('dongfanghong_square', 'noon', 'low'))
    assert.equal(mobile.gl, 0)
    await capture('portrait')
    console.log('Portrait', mobile.calls, 'calls', mobile.triangles, 'triangles')
    const remaining = await page.evaluate(() => window.qa.destroy())
    console.log('After world disposal', remaining)
    assert.equal(remaining.children, 0)
    assert.deepEqual(remaining.afterWorld, remaining.baseline)
    assert.deepEqual(remaining.afterRenderer, { geometries: 0, textures: 0 })
    assert.deepEqual(errors, [])
    await page.close()
  } finally {
    await server.close()
  }
}

try {
  await deployed()
  await campus()
} finally {
  if (errors.length) console.error(errors)
  await browser.close()
}
