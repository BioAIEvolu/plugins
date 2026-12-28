import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import vm from "node:vm"

// Regression tests: light-band chevron direction must strictly equal event sender->receiver,
// even when bots stand close together (<90px) or delegate + return lanes are active simultaneously.
const src = readFileSync(new URL("./page/interchat-view.js", import.meta.url), "utf8")

function makeEl(tag) {
  return {
    tagName: tag, attrs: {}, style: {}, children: [], hidden: false, textContent: "", title: "",
    setAttribute(k, v) { this.attrs[k] = String(v) },
    getAttribute(k) { return this.attrs[k] ?? null },
    append(...nodes) { this.children.push(...nodes) },
    remove() {}, addEventListener() {},
    get innerHTML() { return this._html || "" },
    set innerHTML(v) { this._html = v },
  }
}

function loadIC() {
  const doc = {
    documentElement: { lang: "zh-CN" },
    body: { classList: { contains: () => false } },
    createElement: makeEl,
    createElementNS: (_, t) => makeEl(t),
  }
  const ctx = vm.createContext({ console, document: doc, performance: { now: () => 0 }, getComputedStyle: () => ({ backgroundColor: "rgb(16,24,40)" }) })
  ctx.globalThis = ctx
  vm.runInContext(src, ctx, { filename: "interchat-view.js" })
  return ctx.AgentOfficeInterchat
}
const IC = loadIC()

function visibleChevronDots(container) {
  const svg = container.children[0]
  const glow = svg.children.find((c) => c.getAttribute && c.getAttribute("class") === "interchat-chevron-group")
  return glow.children.filter((el) => el.getAttribute("class") === "interchat-tube" && el.style.display !== "none").map((el) => {
    const m = /translate\(([-\d.]+) ([-\d.]+)\) rotate\(([-\d.]+)\)/.exec(el.getAttribute("transform"))
    const angle = Number(m[3]) * Math.PI / 180
    return { x: Number(m[1]), y: Number(m[2]), angle: Number(m[3]), vx: Math.cos(angle), vy: Math.sin(angle), stroke: el.getAttribute("stroke") }
  })
}

function runSingle({ kind, dir, senderKey, receiverKey, selfSide, sa, ra, animate = false }) {
  const cont = makeEl("div")
  const view = IC.createView(cont, { animate })
  const A = { key: "A", title: "Agent A", session: "session-a", inter: [] }
  const B = { key: "B", title: "Agent B", session: "session-b", inter: [] }
  const wall = Date.now()
  view.setEnabled(true, [A, B], null)
  const self = selfSide === "A" ? { ...A, inter: [{ dir, kind, peer: "Agent B", workRef: "#W12", at: wall, peerKey: "session-b" }] } : { ...A }
  const other = selfSide === "B" ? { ...B, inter: [{ dir, kind, peer: "Agent A", workRef: "#W12", at: wall, peerKey: "session-a" }] } : { ...B }
  view.sync([self, other], { wallNow: wall, now: 1000 })
  assert.ok(view.model.groups.length >= 1, "expected at least one group")
  view.frame([{ key: senderKey === "A" ? "A" : "B", ...sa, visible: true }, { key: receiverKey === "A" ? "A" : "B", ...ra, visible: true }], {
    now: 1016, width: 1280, height: 800, scene: { setInteractions: () => ({ degraded: [] }) }, reducedMotion: false,
  })
  return { view, tubes: visibleChevronDots(cont) }
}

test("short corridors (12-80px) never reverse chevrons for reply or delegate (static & animated)", () => {
  let total = 0
  for (const d of [14, 20, 25, 34, 45, 60, 80]) {
    for (const deg of [0, 35, 90, 145, 200, 265]) {
      for (const [kind, dir, senderKey, receiverKey, selfSide] of [
        ["reply", "in", "B", "A", "A"],
        ["delegate_work", "out", "A", "B", "A"],
      ]) {
        for (const animate of [false, true]) {
          const rad = (deg * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad)
          const sa = { x: 640 - ux * d / 2, y: 400 - uy * d / 2 }
          const ra = { x: 640 + ux * d / 2, y: 400 + uy * d / 2 }
          const { tubes } = runSingle({ kind, dir, senderKey, receiverKey, selfSide, sa, ra, animate })
          for (const t of tubes) {
            total++
            const dot = t.vx * ux + t.vy * uy
            assert.ok(dot > 0.9, `reversed/off-axis chevron for ${kind} d=${d} deg=${deg} animate=${animate}: dot=${dot.toFixed(3)}`)
          }
        }
      }
    }
  }
  assert.ok(total >= 100, `expected chevrons to be drawn on short corridors, got ${total}`)
})

test("real reply shape keeps sender -> receiver direction, bubble label and green done color", () => {
  for (const [sa, ra] of [[{ x: 400, y: 200 }, { x: 380, y: 172 }], [{ x: 300, y: 400 }, { x: 90, y: 300 }]]) {
    const cont = makeEl("div")
    const view = IC.createView(cont, { animate: false })
    const aKey = "dsh|session-a"
    const bKey = "dsh|session-b"
    const nodeA = { key: aKey, session: "session-a", title: "Agent A", inter: [] }
    const nodeB = { key: bKey, session: "session-b", title: "Agent B", inter: [] }
    view.setEnabled(true, [nodeA, nodeB], null)
    const wall = Date.now()
    view.sync([{ ...nodeA, inter: [{ dir: "in", kind: "reply", peer: "Agent B", workRef: "#W12", at: wall, peerKey: "session-peer" }] }, nodeB], { wallNow: wall, now: 1000 })
    assert.equal(view.model.groups.length, 1)
    const g = view.model.groups[0]
    assert.equal(g.senderKey, bKey)
    assert.equal(g.recipients[0].key, aKey)
    assert.equal(IC.bandTone(g.kind), "done")
    assert.equal(IC.bandColor(g.kind), "#10b981")
    const label = IC.groupLabel(g)
    assert.ok(label.startsWith("Agent B → ") && label.includes("返回") && label.includes("#W12"), label)
    // sender is nodeB -> use sa for nodeB and ra for nodeA
    view.frame([{ key: bKey, x: sa.x, y: sa.y, visible: true }, { key: aKey, x: ra.x, y: ra.y, visible: true }], { now: 1016, width: 1280, height: 800, scene: { setInteractions: () => ({ degraded: [] }) }, reducedMotion: false })
    const tubes = visibleChevronDots(cont)
    assert.ok(tubes.length >= 1, "at least one chevron drawn")
    const dx = ra.x - sa.x, dy = ra.y - sa.y, dd = Math.hypot(dx, dy)
    for (const t of tubes) {
      const dot = (t.vx * dx + t.vy * dy) / dd
      assert.ok(dot > 0.9, `chevron must point nodeB->nodeA (dot=${dot.toFixed(3)})`)
    }
  }
})

test("simultaneous delegate A->B and reply B->A occupy separate lanes, never share one overlapping curve", () => {
  for (const dist of [34, 80, 160, 320]) {
    const cont = makeEl("div")
    const view = IC.createView(cont, { animate: false })
    const A = { key: "A", title: "Agent A", session: "session-a", inter: [] }
    const B = { key: "B", title: "Agent B", session: "session-b", inter: [] }
    view.setEnabled(true, [A, B], null)
    const wall = Date.now()
    // A delegates A->B (out on A) and B replies B->A (in reply on A, sender peer = B)
    view.sync([{ ...A, inter: [{ dir: "out", kind: "delegate_work", peer: "Agent B", workRef: "#W13", at: wall }] }, { ...B, inter: [] }], { wallNow: wall, now: 1000 })
    view.sync([{ ...A, inter: [{ dir: "out", kind: "delegate_work", peer: "Agent B", workRef: "#W13", at: wall }, { dir: "in", kind: "reply", peer: "Agent B", workRef: "#W14", at: wall + 100, peerKey: "session-b" }] }, { ...B, inter: [] }], { wallNow: wall + 100, now: 1100 })
    assert.equal(view.model.groups.length, 2, "delegate and reply form two groups")
    const sa = { x: 400, y: 300 }, ra = { x: 400 + dist, y: 300 }
    view.frame([{ key: "A", ...sa, visible: true }, { key: "B", ...ra, visible: true }], { now: 1120, width: 1280, height: 800, scene: { setInteractions: () => ({ degraded: [] }) }, reducedMotion: false })
    const svg = cont.children[0]
    const glow = svg.children.find((c) => c.getAttribute && c.getAttribute("class") === "interchat-chevron-group")
    const beds = glow.children.filter((el) => el.getAttribute("class") === "interchat-ribbon-bed" && el.style.display !== "none")
    assert.equal(beds.length, 2, "two ribbon lanes drawn")
    const pStart = (dStr) => { const m = /M([-\d.]+) ([-\d.]+)/.exec(dStr); return [Number(m[1]), Number(m[2])] }
    const p0 = pStart(beds[0].getAttribute("d")), p1 = pStart(beds[1].getAttribute("d"))
    const laneSep = Math.hypot(p0[0] - p1[0], p0[1] - p1[1])
    assert.ok(laneSep >= 20, `bidirectional lanes must be separated, got start separation ${laneSep.toFixed(2)} at dist=${dist}`)
    // directions of lanes: first lane A->B (+x), second B->A (-x) (order follows model.groups insertion)
    const tubes = visibleChevronDots(cont)
    assert.ok(tubes.length >= 2)
    const rightward = tubes.filter((t) => t.vx > 0.9 && t.stroke === IC.bandColor("delegate_work"))
    const leftward = tubes.filter((t) => t.vx < -0.9 && t.stroke === IC.bandColor("reply"))
    assert.ok(rightward.length >= 1 && leftward.length >= 1, `expected both blue A->B and green B->A chevrons, got right=${rightward.length} left=${leftward.length}`)
  }
})

test("bandTone/bandColor and chevron shape unchanged", () => {
  assert.equal(IC.bandColor("reply"), "#10b981")
  assert.equal(IC.bandColor("report"), "#10b981")
  assert.equal(IC.bandColor("delegate_work"), "#22d3ee")
  assert.equal(IC.bandColor("request"), "#22d3ee")
  assert.equal(IC.BAND_STYLE.chevronD, "M-8 -7.2 L11 0 L-8 7.2")
})