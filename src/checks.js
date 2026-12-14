import FingerprintJS, { sources, murmurX64Hash128 } from '@fingerprintjs/fingerprintjs'

const HEX32 = /^[0-9a-f]{32}$/

function check(name, fn) {
  return { name, fn }
}

/**
 * Each check gets the current run ({ result, agent }) and returns { ok, detail }.
 * Throwing counts as a failure and the message becomes the detail.
 */
export function buildChecks(pkgVersion) {
  return [
    check('load() resolves to an agent with a get() method', async () => {
      const agent = await FingerprintJS.load({ monitoring: false })
      return { ok: typeof agent?.get === 'function', detail: typeof agent?.get }
    }),

    check('visitorId is a 32-char lowercase hex string (128-bit hash)', async ({ result }) => ({
      ok: HEX32.test(result.visitorId),
      detail: result.visitorId,
    })),

    check('confidence.score is a number between 0 and 1', async ({ result }) => {
      const s = result.confidence?.score
      return { ok: typeof s === 'number' && s >= 0 && s <= 1, detail: String(s) }
    }),

    check('result.version matches the installed package version', async ({ result }) => ({
      ok: result.version === pkgVersion,
      detail: `${result.version} vs ${pkgVersion}`,
    })),

    check('one component per built-in source, same names', async ({ result }) => {
      const want = Object.keys(sources).sort()
      const got = Object.keys(result.components).sort()
      const missing = want.filter((k) => !got.includes(k))
      const extra = got.filter((k) => !want.includes(k))
      return {
        ok: missing.length === 0 && extra.length === 0,
        detail: `${got.length}/${want.length}` + (missing.length ? ` missing: ${missing.join(',')}` : '') + (extra.length ? ` extra: ${extra.join(',')}` : ''),
      }
    }),

    check('every component has a duration and exactly one of value / error', async ({ result }) => {
      const bad = Object.entries(result.components).filter(([, c]) => {
        const hasValue = 'value' in c
        const hasError = 'error' in c
        return typeof c.duration !== 'number' || hasValue === hasError
      })
      return { ok: bad.length === 0, detail: bad.length ? bad.map(([k]) => k).join(', ') : 'all well-formed' }
    }),

    check('hashComponents(components) reproduces visitorId', async ({ result }) => {
      const h = FingerprintJS.hashComponents(result.components)
      return { ok: h === result.visitorId, detail: h }
    }),

    check('hash ignores key order (components are sorted before hashing)', async ({ result }) => {
      const reversed = Object.fromEntries(Object.entries(result.components).reverse())
      const h = FingerprintJS.hashComponents(reversed)
      return { ok: h === result.visitorId, detail: h === result.visitorId ? 'same hash' : h }
    }),

    check('dropping one component changes the hash', async ({ result }) => {
      // eslint-disable-next-line no-unused-vars
      const { languages, ...rest } = result.components
      const h = FingerprintJS.hashComponents(rest)
      return { ok: h !== result.visitorId && HEX32.test(h), detail: `without languages → ${h}` }
    }),

    check('murmurX64Hash128 is deterministic and sensitive to 1 char', async () => {
      const a1 = murmurX64Hash128('fp-bench')
      const a2 = murmurX64Hash128('fp-bench')
      const b = murmurX64Hash128('fp-bencH')
      return { ok: a1 === a2 && a1 !== b && HEX32.test(a1), detail: `${a1.slice(0, 10)}… / ${b.slice(0, 10)}…` }
    }),

    check('calling get() twice on the same agent gives the same id', async ({ agent, result }) => {
      const again = await agent.get()
      return { ok: again.visitorId === result.visitorId, detail: again.visitorId }
    }),

    check('a second, independent agent gives the same id', async ({ result }) => {
      const other = await FingerprintJS.load({ monitoring: false })
      const r = await other.get()
      return { ok: r.visitorId === result.visitorId, detail: r.visitorId }
    }),

    check('componentsToDebugString() is valid JSON with the same keys', async ({ result }) => {
      const parsed = JSON.parse(FingerprintJS.componentsToDebugString(result.components))
      const same = Object.keys(parsed).length === Object.keys(result.components).length
      return { ok: same, detail: `${Object.keys(parsed).length} keys` }
    }),

    check('custom components can be added and hashed (docs/extending.md)', async ({ result }) => {
      const extended = { ...result.components, fpBench: { value: 'hello', duration: 0 } }
      const h = FingerprintJS.hashComponents(extended)
      return { ok: HEX32.test(h) && h !== result.visitorId, detail: h }
    }),
  ]
}

export async function runChecks(checks, ctx, onUpdate) {
  const out = checks.map((c) => ({ name: c.name, state: 'run', detail: '' }))
  onUpdate(out)
  for (let i = 0; i < checks.length; i++) {
    const t0 = performance.now()
    try {
      const { ok, detail } = await checks[i].fn(ctx)
      out[i] = { name: checks[i].name, state: ok ? 'pass' : 'fail', detail, ms: performance.now() - t0 }
    } catch (err) {
      out[i] = { name: checks[i].name, state: 'fail', detail: `threw: ${err?.message ?? err}`, ms: performance.now() - t0 }
    }
    onUpdate(out)
  }
  return out
}
