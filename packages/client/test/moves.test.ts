import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import { AnimState } from '@schizo/engine'
import { Keep, Suppress, moveFrame } from '../src/render/rig/moves'
import { HANG_MOVE, STOCK_MOVES, VAULT_MOVE, WALLRUN_MOVE } from '../src/render/rig/stock-moves'

/**
 * The movement registry (ADR 0005) exists so a game can carry only the
 * traversal it uses. That claim is only true while the DRIVER stays ignorant
 * of the states, so both halves are pinned here: the lookup semantics, and the
 * absence of state names in `rig.ts`.
 */

describe('the move registry', () => {
  it('an empty registry means no move owns anything', () => {
    // The actual product claim: a top-down shooter passes `moves: []` and the
    // driver behaves as though hang, vault and wallrun were never written.
    for (const st of [AnimState.HANG, AnimState.MANTLE, AnimState.VAULT, AnimState.WALLRUN]) {
      const mf = moveFrame([], st)
      expect(mf.active).toBeUndefined()
      expect(mf.ownsBody).toBe(false)
      expect(mf.ownsArms).toBe(false)
      expect(mf.blocksHover).toBe(false)
      expect(mf.keepsAim).toBe(false)
      expect(mf.keepsBob).toBe(false)
    }
  })

  it('resolves each stock state to its module', () => {
    expect(moveFrame(STOCK_MOVES, AnimState.HANG).active).toBe(HANG_MOVE)
    // One module, two states — a mantle is the back half of a hang.
    expect(moveFrame(STOCK_MOVES, AnimState.MANTLE).active).toBe(HANG_MOVE)
    expect(moveFrame(STOCK_MOVES, AnimState.VAULT).active).toBe(VAULT_MOVE)
    expect(moveFrame(STOCK_MOVES, AnimState.WALLRUN).active).toBe(WALLRUN_MOVE)
    expect(moveFrame(STOCK_MOVES, AnimState.NORMAL).active).toBeUndefined()
  })

  it('carries the exclusions the driver used to hardcode', () => {
    // `climbing` — the old aggregate. A hang or a vault owns the pose; a
    // wallrun does NOT, because it composes over a real run.
    expect(moveFrame(STOCK_MOVES, AnimState.HANG).ownsBody).toBe(true)
    expect(moveFrame(STOCK_MOVES, AnimState.VAULT).ownsBody).toBe(true)
    expect(moveFrame(STOCK_MOVES, AnimState.WALLRUN).ownsBody).toBe(false)
    // A hanging head stays on the player's look; a vaulting one does not.
    expect(moveFrame(STOCK_MOVES, AnimState.HANG).keepsAim).toBe(true)
    expect(moveFrame(STOCK_MOVES, AnimState.VAULT).keepsAim).toBe(false)
    // A low-|vy| wallrun is not a hover, and it keeps the gait bob.
    expect(moveFrame(STOCK_MOVES, AnimState.WALLRUN).blocksHover).toBe(true)
    expect(moveFrame(STOCK_MOVES, AnimState.WALLRUN).keepsBob).toBe(true)
    // A HANG keeps the doll: its legs hang off a pinned pelvis and gravity is
    // the honest thing for them to follow (ADR 0063). A rig-driven SEQUENCE
    // does not — a doll trailing behind a mantle or a vault fights the pose.
    expect(moveFrame(STOCK_MOVES, AnimState.HANG).keepsDoll).toBe(true)
    expect(moveFrame(STOCK_MOVES, AnimState.VAULT).keepsDoll).toBe(false)
    expect(moveFrame(STOCK_MOVES, AnimState.WALLRUN).keepsDoll).toBe(false)
  })

  it('a module that owns the arms provides them, and vice versa', () => {
    // A declared suppression with nothing behind it is a silent no-op — the
    // driver would gate wield/carry out and then put nothing in their place.
    for (const m of STOCK_MOVES) {
      if (m.suppresses & Suppress.ARMS) expect(m.arms, `${m.name} arms`).toBeDefined()
      if (m.suppresses & Suppress.BODY) expect(m.targets, `${m.name} targets`).toBeDefined()
      if (m.overGait) expect(m.targets, `${m.name} overGait targets`).toBeDefined()
      // Owning the body and composing over the gait are contradictory.
      expect(Boolean(m.suppresses & Suppress.BODY) && m.overGait === true).toBe(false)
      expect(m.states.length).toBeGreaterThan(0)
      // `keeps` is a closed set — an undeclared bit is a module asking for a
      // capability the driver does not implement, which fails silently.
      expect(m.keeps & ~(Keep.AIM | Keep.BOB | Keep.DOLL)).toBe(0)
      // …and DOLL only means anything to a move that took the pose away in the
      // first place. On anything else it is a no-op nobody would notice.
      if (m.keeps & Keep.DOLL) expect(m.suppresses & Suppress.BODY, `${m.name} keeps DOLL`).toBeTruthy()
    }
  })

  it('no two stock modules claim the same state', () => {
    const seen = new Set<number>()
    for (const m of STOCK_MOVES) {
      for (const st of m.states) {
        expect(seen.has(st), `state ${st} claimed twice`).toBe(false)
        seen.add(st)
      }
    }
  })

  it('the driver does not IMPORT the stock moves', () => {
    // The difference between "you can turn it off" and "you do not ship it".
    // `rig.ts` imports the registry machinery; if it also imported the stock
    // set, every game would bundle hang, vault and wallrun no matter what its
    // views declared, and `moves: []` would be a runtime flag rather than a
    // way to leave code out.
    // Imports, not mentions — a doc comment naming the file is fine, an
    // `import` is what puts it in the graph.
    const importsOf = (src: string): string[] =>
      [...src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
    const driver = importsOf(readFileSync(new URL('../src/render/rig.ts', import.meta.url), 'utf8'))
    expect(driver.some((i) => i.includes('stock-moves'))).toBe(false)
    // …and the registry itself must stay clean, or the driver picks them up
    // transitively through it.
    const reg = importsOf(readFileSync(new URL('../src/render/rig/moves.ts', import.meta.url), 'utf8'))
    for (const st of ['states/hang', 'states/vault', 'states/wallrun', 'stock-moves']) {
      expect(reg.some((i) => i.includes(st)), `moves.ts imports ${st}`).toBe(false)
    }
  })

  it('the stock pawn view does not import the stock moves', () => {
    // The last link in the chain, and the one that made the difference between
    // a runtime flag and a smaller bundle. `pawnView()` used to declare
    // `moves: STOCK_MOVES`; a game overriding it with `[]` still pulled
    // hang/vault/wallrun in through that import. Measured, the "slimmed" build
    // came out 27 bytes BIGGER.
    //
    // With the declaration moved to content, dropping it removes 6,285 bytes
    // and every `wallrun` symbol from the bundle.
    // Imports, not mentions — the file explains WHY it must not import them,
    // which is exactly the sort of comment a naive grep would trip over.
    const src = readFileSync(new URL('../../body/src/view.ts', import.meta.url), 'utf8')
    const imports = [...src.matchAll(/^\s*import[^'"]*['"]([^'"]+)['"]/gm)].map((m) => m[1])
    expect(imports.some((i) => i.includes('client/moves')), 'pawnView() imports the moves API')
      .toBe(false)
  })

  it('framework tuning holds no move-private number', () => {
    // A droppable move has to carry its own feel, or "copy the folder" gives
    // the next game the motion without the tuning that made it read. So the
    // move's numbers live at the top of the move's file, and `rig/tuning.ts`
    // — which every game bundles — keeps none of them.
    //
    // Prefix-matched rather than listed, so a NEW wallrun number added to
    // framework tuning fails here too. The recipe in `render/CLAUDE.md` says
    // where they go instead.
    const src = readFileSync(new URL('../src/render/rig/tuning.ts', import.meta.url), 'utf8')
    const exported = [...src.matchAll(/^export const (\w+)/gm)].map((m) => m[1])
    // The two that CANNOT follow: each is one half of a sim↔render pair, and
    // `pawn-coupling.test.ts` pins it to the pawn's number. A shared number
    // gets one definition, and framework tuning is where it lives.
    const SHARED_WITH_THE_SIM = ['CLIMB_HANG', 'CLIMB_IN', 'VAULT_DUR']
    for (const name of exported) {
      if (SHARED_WITH_THE_SIM.includes(name)) continue
      expect(
        /^(HANG|MANTLE|CLIMB|VAULT|WALLRUN)_/.test(name),
        `rig/tuning.ts exports ${name}, which belongs beside its move`,
      ).toBe(false)
    }
    expect(exported).toEqual(expect.arrayContaining(SHARED_WITH_THE_SIM))
  })

  it('a stock move imports nothing from tuning that a content move could not', () => {
    // The claim behind `@schizo/client/moves`: the stock three are written
    // against the PUBLIC move API and nothing else, so they could be lifted
    // into `content/moves/*.view.ts` unchanged. The way that quietly stops
    // being true is a stock module reaching into `rig/tuning.ts` for something
    // the subpath does not re-export — legal for a package-internal file,
    // impossible for content, and invisible until someone tries the move.
    const named = (src: string, from: RegExp): string[] =>
      // `type` may sit on the statement (`export type {A, B}`) or on the
      // specifier (`import {A, type B}`) — both mean published/imported here.
      [...src.matchAll(/(?:import|export)\s*(?:type\s*)?\{([^}]*)\}\s*from\s*['"]([^'"]+)['"]/g)]
        .filter((m) => from.test(m[2]))
        .flatMap((m) => m[1].split(','))
        .map((s) => s.trim().replace(/^type\s+/, ''))
        .filter(Boolean)
    const published = new Set(
      named(readFileSync(new URL('../src/moves.ts', import.meta.url), 'utf8'), /rig\/tuning$/),
    )
    expect(published.size).toBeGreaterThan(0) // the parse works at all
    for (const mod of ['hang', 'vault', 'wallrun']) {
      const src = readFileSync(new URL(`../src/render/rig/states/${mod}.ts`, import.meta.url), 'utf8')
      for (const sym of named(src, /\.\.\/tuning$/)) {
        expect(published.has(sym), `states/${mod}.ts takes ${sym} from tuning, but @schizo/client/moves does not publish it`)
          .toBe(true)
      }
    }
  })

  it('the driver does not name a droppable state', () => {
    // THE guard. `rig.ts` used to reference hang/mantle/vault/wallrun 37 times
    // — in the blend lifecycle, the FK dispatch, the arm passes, and a dozen
    // scattered exclusion predicates — which is why a game could not drop one:
    // the driver mentioned it by name in conditions other states read.
    //
    // If this fails, someone added a fifth insertion back into `pose()`. The
    // fix is a declared capability on the module, not a condition here.
    const src = readFileSync(new URL('../src/render/rig.ts', import.meta.url), 'utf8')
    for (const name of ['HANG', 'MANTLE', 'VAULT', 'WALLRUN']) {
      expect(src.includes(`AnimState.${name}`), `rig.ts names AnimState.${name}`).toBe(false)
    }
    for (const local of ['hangish', 'vaulting', 'wallrunning', 'mantling']) {
      expect(src.includes(local), `rig.ts still computes \`${local}\``).toBe(false)
    }
    // RAGDOLL stays on purpose: it is the doll blend, not a droppable move.
    expect(src.includes('AnimState.RAGDOLL')).toBe(true)
  })
})
