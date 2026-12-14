import FingerprintJS, { murmurX64Hash128 } from '@fingerprintjs/fingerprintjs'
import pkg from '@fingerprintjs/fingerprintjs/package.json'
import { buildChecks, runChecks } from './checks.js'

// Rough grouping of the 42 built-in sources, only used for display.
const GROUPS = {
  canvas: 'render', webGlBasics: 'render', webGlExtensions: 'render',
  audio: 'audio', audioBaseLatency: 'audio',
  fonts: 'fonts', fontPreferences: 'fonts',
  hardwareConcurrency: 'hardware', deviceMemory: 'hardware', architecture: 'hardware', cpuClass: 'hardware',
  osCpu: 'hardware', platform: 'hardware', touchSupport: 'hardware',
  screenResolution: 'screen', screenFrame: 'screen', colorDepth: 'screen', colorGamut: 'screen', hdr: 'screen',
  monochrome: 'screen',
  invertedColors: 'a11y', forcedColors: 'a11y', contrast: 'a11y', reducedMotion: 'a11y', reducedTransparency: 'a11y',
  languages: 'locale', timezone: 'locale', dateTimeLocale: 'locale',
  sessionStorage: 'storage', localStorage: 'storage', indexedDB: 'storage', openDatabase: 'storage',
  cookiesEnabled: 'storage',
  pdfViewerEnabled: 'browser', plugins: 'browser', userAgentData: 'browser', vendor: 'browser', vendorFlavors: 'browser',
  math: 'engine', domBlockers: 'extensions', applePay: 'apple', privateClickMeasurement: 'apple',
}

// Sources that tend to change on their own: window moves, monitor swaps, browser updates, ad-block list updates.
const VOLATILE = ['screenFrame', 'screenResolution', 'domBlockers', 'userAgentData', 'audioBaseLatency']

const HISTORY_KEY = 'fp-bench.history.v1'
const HISTORY_MAX = 25

const $ = (id) => document.getElementById(id)

const state = {
  runNo: 0,
  agent: null,
  result: null,
  loadMs: 0,
  getMs: 0,
  excluded: new Set(),
  openRows: new Set(),
  busy: false,
}

/* ---------- helpers ---------- */

function fmtMs(ms) {
  return ms < 10 ? ms.toFixed(1) : Math.round(ms).toString()
}

function fmtTime(ts) {
  const d = new Date(ts)
  const today = new Date().toDateString() === d.toDateString()
  const time = d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })
  return today ? `today ${time}` : `${d.toLocaleDateString()} ${time}`
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
}

function previewValue(v) {
  if (v === undefined) return 'undefined'
  const s = JSON.stringify(v, (_k, x) => (typeof x === 'string' && x.startsWith('data:image') ? `[image ${x.length} chars]` : x))
  return s.length > 110 ? s.slice(0, 110) + '…' : s
}

function componentStatus(c) {
  if ('error' in c) return 'error'
  const v = c.value
  if (v === undefined || v === null) return 'n/a'
  if (v && typeof v === 'object' && (v.geometry === 'skipped' || v.geometry === 'unsupported' || v.geometry === 'unstable')) return v.geometry
  return 'ok'
}

function componentHash(c) {
  return murmurX64Hash128('error' in c ? 'error' : JSON.stringify(c.value) ?? 'undefined')
}

let toastTimer
function toast(msg) {
  const el = $('toast')
  el.textContent = msg
  el.hidden = false
  clearTimeout(toastTimer)
  toastTimer = setTimeout(() => (el.hidden = true), 1600)
}

async function copy(text, label = 'Copied') {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const ta = document.createElement('textarea')
    ta.value = text
    document.body.appendChild(ta)
    ta.select()
    document.execCommand('copy')
    ta.remove()
  }
  toast(label)
}

async function collect() {
  const t0 = performance.now()
  const agent = await FingerprintJS.load({ monitoring: false })
  const t1 = performance.now()
  const result = await agent.get()
  const t2 = performance.now()
  return { agent, result, loadMs: t1 - t0, getMs: t2 - t1 }
}

/* ---------- 01 result ---------- */

function renderResult() {
  const { result, loadMs, getMs } = state
  const comps = Object.values(result.components)
  const errors = comps.filter((c) => 'error' in c).length

  $('r-id').textContent = result.visitorId
  $('r-score').textContent = result.confidence.score.toFixed(2)
  $('r-load').textContent = fmtMs(loadMs) + ' ms'
  $('r-get').textContent = fmtMs(getMs) + ' ms'
  $('r-count').textContent = comps.length
  $('r-errors').textContent = errors
  $('r-errors').style.color = errors ? 'var(--bad)' : ''
  const p = result.components.platform
  $('r-platform').textContent = 'value' in p ? p.value : '?'
  $('r-comment').textContent = result.confidence.comment
    ? `confidence.comment from the library: "${result.confidence.comment}"`
    : ''
  $('m-run').textContent = '#' + state.runNo
  $('v-short').textContent = result.visitorId
}

/* ---------- 04 history ---------- */

function loadHistory() {
  try {
    return JSON.parse(localStorage.getItem(HISTORY_KEY)) ?? []
  } catch {
    return []
  }
}

function saveRunToHistory() {
  const hist = loadHistory()
  const prev = hist[0] ?? null
  const h = {}
  for (const [k, c] of Object.entries(state.result.components)) h[k] = componentHash(c)
  hist.unshift({ at: Date.now(), id: state.result.visitorId, version: state.result.version, h })
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(hist.slice(0, HISTORY_MAX)))
  } catch {
    /* storage full or blocked; the table just won't persist */
  }
  return prev
}

function renderHistory(prev) {
  const hist = loadHistory()
  const now = state.result.visitorId
  const tbody = $('v-table').querySelector('tbody')
  tbody.innerHTML = hist
    .map((e, i) => {
      const same = e.id === now
      const tag = i === 0 ? '<span class="muted">this run</span>' : `<span class="match match--${same ? 'same' : 'diff'}">${same ? 'same' : 'different'}</span>`
      return `<tr><td>${fmtTime(e.at)}</td><td class="mono">${e.id}</td><td class="mono">${escapeHtml(e.version)}</td><td>${tag}</td></tr>`
    })
    .join('')

  const box = $('v-diff')
  if (!prev) {
    box.innerHTML = `<p class="note">First run in this browser. Reload the page to get something to compare against.</p>`
    return
  }
  const cur = hist[0].h
  const changed = Object.keys({ ...cur, ...prev.h }).filter((k) => cur[k] !== prev.h[k])
  if (prev.id === now) {
    box.innerHTML = `<p class="verdict verdict--ok">Same ID as the previous run (${fmtTime(prev.at)}).</p>`
  } else {
    box.innerHTML = `<p class="verdict verdict--bad">ID changed since the previous run (${fmtTime(prev.at)}).</p>
      <p>Components that differ: ${changed.map((k) => `<code>${k}</code>`).join(' ') || '<span class="muted">none (the library version changed?)</span>'}</p>`
  }
}

/* ---------- 05 components ---------- */

function renderComponents() {
  const comps = state.result.components
  const q = $('c-filter').value.trim().toLowerCase()
  const rows = []
  for (const [name, c] of Object.entries(comps)) {
    const group = GROUPS[name] ?? 'other'
    if (q && !name.toLowerCase().includes(q) && !group.includes(q)) continue
    const st = componentStatus(c)
    const pill = st === 'ok' ? 'ok' : st === 'error' ? 'err' : 'skip'
    const off = state.excluded.has(name)
    const val = 'error' in c ? `${c.error?.name ?? 'Error'}: ${c.error?.message ?? c.error}` : previewValue(c.value)
    rows.push(`<tr class="${off ? 'is-off' : ''}" data-k="${name}">
      <td><input type="checkbox" data-k="${name}" ${off ? '' : 'checked'} aria-label="include ${name}"></td>
      <td><button data-open="${name}">${name}</button>${VOLATILE.includes(name) ? ' <span class="muted" title="tends to change on its own">~</span>' : ''}</td>
      <td class="muted">${group}</td>
      <td><span class="pill pill--${pill}">${st}</span></td>
      <td class="r mono">${fmtMs(c.duration)}</td>
      <td><div class="val" title="click the name for the full value">${escapeHtml(val)}</div></td>
    </tr>`)
    if (state.openRows.has(name)) {
      rows.push(`<tr class="detailrow"><td></td><td colspan="5"><pre>${escapeHtml(FingerprintJS.componentsToDebugString({ [name]: c }))}</pre></td></tr>`)
    }
  }
  $('c-table').querySelector('tbody').innerHTML = rows.join('') || `<tr><td colspan="6" class="muted">no match</td></tr>`
  renderCustomId()
}

function renderCustomId() {
  const comps = state.result.components
  const kept = Object.fromEntries(Object.entries(comps).filter(([k]) => !state.excluded.has(k)))
  const id = FingerprintJS.hashComponents(kept)
  $('c-id').textContent = id
  const n = state.excluded.size
  $('c-state').innerHTML =
    n === 0
      ? `all ${Object.keys(comps).length} sources<br><span class="match match--same">= visitorId</span>`
      : `${n} dropped: ${[...state.excluded].join(', ')}<br><span class="match match--diff">≠ visitorId</span>`
}

/* ---------- 06 timing ---------- */

function renderTiming() {
  const entries = Object.entries(state.result.components).sort((a, b) => b[1].duration - a[1].duration)
  const max = Math.max(1, ...entries.map(([, c]) => c.duration))
  $('t-bars').innerHTML = entries
    .map(
      ([k, c]) => `<div class="lbl">${k}</div>
      <div class="track" data-k="${k}"><div class="bar" style="width:${Math.max(0.3, (c.duration / max) * 100)}%"></div></div>
      <div class="ms">${fmtMs(c.duration)}</div>`,
    )
    .join('')
}

function wireTimingTooltip() {
  const tip = $('t-tip')
  $('t-bars').addEventListener('mousemove', (e) => {
    const track = e.target.closest('.track')
    if (!track) return (tip.hidden = true)
    const k = track.dataset.k
    const c = state.result.components[k]
    const total = state.loadMs + state.getMs
    tip.innerHTML = `<b>${k}</b><br>${fmtMs(c.duration)} ms · ${((c.duration / total) * 100).toFixed(1)}% of load+get<br>group: ${GROUPS[k] ?? 'other'} · ${componentStatus(c)}`
    tip.hidden = false
    tip.style.left = Math.min(e.clientX + 14, window.innerWidth - 330) + 'px'
    tip.style.top = e.clientY + 14 + 'px'
  })
  $('t-bars').addEventListener('mouseleave', () => (tip.hidden = true))
}

/* ---------- 07 canvas ---------- */

const CANVAS_NOTES = {
  skipped: 'Rendering was skipped on purpose: this browser adds noise to canvas reads (Safari 17+ private mode, Firefox 120+ with strict tracking protection), so the image would change on every load.',
  unsupported: 'This browser has no usable 2D canvas.',
  unstable: 'The library drew the image twice and got different pixels, so it marks it unstable and leaves it out.',
}

function renderCanvas() {
  const c = state.result.components.canvas
  const note = []
  for (const [slot, key] of [['cv-geo', 'geometry'], ['cv-text', 'text']]) {
    const el = $(slot)
    if ('error' in c) {
      el.textContent = 'error'
      continue
    }
    const v = c.value[key]
    if (typeof v === 'string' && v.startsWith('data:')) {
      el.innerHTML = `<img alt="${key} canvas" src="${v}">`
    } else {
      el.textContent = v
      if (CANVAS_NOTES[v] && !note.includes(CANVAS_NOTES[v])) note.push(CANVAS_NOTES[v])
    }
  }
  if (!('error' in c)) note.push(`winding rule supported: ${c.value.winding}.`)
  $('cv-note').textContent = note.join(' ')
}

/* ---------- 08 raw ---------- */

function renderRaw() {
  $('raw').textContent = FingerprintJS.componentsToDebugString(state.result.components)
}

/* ---------- 03 stability ---------- */

async function runStability() {
  const n = Number($('stab-n').value)
  const btn = $('btn-stab')
  btn.disabled = true
  const ids = []
  const perKey = {}
  const times = []
  for (let i = 0; i < n; i++) {
    $('stab-status').textContent = `run ${i + 1}/${n}`
    const { result, loadMs, getMs } = await collect()
    ids.push(result.visitorId)
    times.push(loadMs + getMs)
    for (const [k, c] of Object.entries(result.components)) {
      ;(perKey[k] ??= new Map()).set(componentHash(c), previewValue('error' in c ? 'error' : c.value))
    }
    $('stab-bar').style.width = ((i + 1) / n) * 100 + '%'
  }
  btn.disabled = false

  const unique = [...new Set(ids)]
  const varying = Object.entries(perKey).filter(([, m]) => m.size > 1)
  const sorted = [...times].sort((a, b) => a - b)
  const median = sorted[Math.floor(sorted.length / 2)]
  $('stab-status').textContent = `${n} runs · ${fmtMs(sorted[0])} / ${fmtMs(median)} / ${fmtMs(sorted.at(-1))} ms (min / median / max)`

  let html =
    unique.length === 1
      ? `<p class="verdict verdict--ok">Stable: all ${n} runs produced ${unique[0]}.</p>`
      : `<p class="verdict verdict--bad">Unstable: ${unique.length} different IDs over ${n} runs.</p>`
  if (unique.length > 1) {
    const counts = unique.map((id) => [id, ids.filter((x) => x === id).length])
    html += `<table class="grid"><thead><tr><th>visitorId</th><th class="r">runs</th></tr></thead><tbody>${counts
      .map(([id, k]) => `<tr><td class="mono">${id}</td><td class="r mono">${k}</td></tr>`)
      .join('')}</tbody></table>`
  }
  if (varying.length) {
    html += `<p>Components that changed between runs:</p><table class="grid"><thead><tr><th>source</th><th class="r">distinct values</th><th>values seen</th></tr></thead><tbody>${varying
      .map(
        ([k, m]) =>
          `<tr><td class="mono">${k}</td><td class="r mono">${m.size}</td><td class="mono">${[...m.values()].map(escapeHtml).join('<br>')}</td></tr>`,
      )
      .join('')}</tbody></table>`
  } else {
    html += `<p class="note">No component changed between runs.</p>`
  }
  $('stab-out').innerHTML = html
}

/* ---------- 02 checks ---------- */

async function doChecks() {
  const btn = $('btn-checks')
  btn.disabled = true
  const list = $('checks')
  const final = await runChecks(buildChecks(pkg.version), { result: state.result, agent: state.agent }, (rows) => {
    list.innerHTML = rows
      .map(
        (r) => `<li><span class="tag tag--${r.state}">${r.state === 'run' ? '…' : r.state.toUpperCase()}</span>
        <span>${escapeHtml(r.name)}</span><span class="detail">${escapeHtml(r.detail ?? '')}</span></li>`,
      )
      .join('')
  })
  const passed = final.filter((r) => r.state === 'pass').length
  list.insertAdjacentHTML(
    'beforeend',
    `<li class="checks__sum" style="display:block;border:0"><b class="${passed === final.length ? 'tag--pass' : 'tag--fail'}">${passed}/${final.length} passed</b></li>`,
  )
  btn.disabled = false
}

/* ---------- main run ---------- */

async function run() {
  if (state.busy) return
  state.busy = true
  $('btn-rerun').disabled = true
  $('r-id').textContent = 'collecting…'
  try {
    const { agent, result, loadMs, getMs } = await collect()
    Object.assign(state, { agent, result, loadMs, getMs })
    state.runNo++
    const prev = saveRunToHistory()
    renderResult()
    renderHistory(prev)
    renderComponents()
    renderTiming()
    renderCanvas()
    renderRaw()
  } catch (err) {
    $('r-id').textContent = 'failed: ' + (err?.message ?? err)
    console.error(err)
  } finally {
    state.busy = false
    $('btn-rerun').disabled = false
  }
}

function wire() {
  $('m-version').textContent = pkg.version
  $('btn-rerun').addEventListener('click', run)
  $('btn-copy-id').addEventListener('click', () => state.result && copy(state.result.visitorId, 'ID copied'))
  $('btn-copy-raw').addEventListener('click', () => copy($('raw').textContent, 'Debug output copied'))
  $('btn-download').addEventListener('click', () => {
    if (!state.result) return
    const { visitorId, confidence, version, components } = state.result
    const body = JSON.stringify(
      { visitorId, confidence, version, collectedAt: new Date().toISOString(), userAgent: navigator.userAgent, components: JSON.parse(FingerprintJS.componentsToDebugString(components)) },
      null,
      2,
    )
    const a = document.createElement('a')
    a.href = URL.createObjectURL(new Blob([body], { type: 'application/json' }))
    a.download = `fingerprint-${visitorId.slice(0, 8)}.json`
    a.click()
    URL.revokeObjectURL(a.href)
  })

  $('btn-checks').addEventListener('click', () => state.result && doChecks())
  $('btn-stab').addEventListener('click', runStability)
  $('btn-clear-history').addEventListener('click', () => {
    localStorage.removeItem(HISTORY_KEY)
    saveRunToHistory()
    renderHistory(null)
    toast('History cleared')
  })

  $('c-filter').addEventListener('input', renderComponents)
  $('c-table').addEventListener('change', (e) => {
    const k = e.target.dataset.k
    if (!k) return
    e.target.checked ? state.excluded.delete(k) : state.excluded.add(k)
    renderComponents()
  })
  $('c-table').addEventListener('click', (e) => {
    const k = e.target.dataset?.open
    if (!k) return
    state.openRows.has(k) ? state.openRows.delete(k) : state.openRows.add(k)
    renderComponents()
  })
  $('btn-tick-all').addEventListener('click', () => {
    state.excluded.clear()
    renderComponents()
  })
  $('btn-stable').addEventListener('click', () => {
    VOLATILE.forEach((k) => state.excluded.add(k))
    renderComponents()
  })

  wireTimingTooltip()
}

wire()
run().then(() => state.result && doChecks())
