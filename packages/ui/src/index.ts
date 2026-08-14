/**
 * @schizo/ui — the mechanism behind an in-scene interface, and nothing else.
 *
 * This package knows about rectangles, textures, focus and events. It does not
 * know a colour, a panel, a tab, a readout or a key: those are a GAME's
 * identity, they live in `content/`, and the boundary is what makes this
 * reusable rather than a second copy of one game's look.
 *
 * The test, when it is unclear which side a thing belongs on: *does the file
 * name a colour, a panel, a tab, a readout, or a key?* Then it is content.
 *
 * What it gives a world:
 *
 * - **A surface** (`UiSurface`) — its own scene and a camera that never moves,
 *   composited onto the END of the world's post chain, so the grade, the fog
 *   and the vignette can never reach the UI.
 * - **Panels** — a canvas painted in CSS-pixel space, mapped onto a quad at an
 *   angle, repainted only when its state actually moved.
 * - **Layout** — rectangles and a focus graph, pure arithmetic, so a panel can
 *   be asserted to fit and to be fully navigable without a browser.
 * - **Routing** — a pointer to a panel coordinate, and a held stick to one
 *   direction at a sane repeat rate.
 */

export { type Rect, rect, EMPTY, hit, overlaps, contains, cx, cy, inset, rows, cols, splitTop, splitBottom, splitLeft, splitRight, stack } from './layout/rect'
export { FocusGraph, FocusBuilder, type FocusNode, type Dir } from './layout/focus'

export { type TextStyle, measureText, drawText, drawClipped } from './paint/text'
export { beginPaint, line, ruleTop, ruleLeft, fill, outline, segments, segmentsFractional } from './paint/canvas'

export { UiSurface } from './surface/scene'
export { Panel, type PanelOpts, type PanelLayout, type Anchor } from './surface/panel'
export { Drift, driftThrowFraction, MAX_YAW as DRIFT_MAX_YAW, MAX_PITCH as DRIFT_MAX_PITCH } from './surface/drift'
export { panelMaterial, configurePanelTexture, type PanelMaterialOpts } from './surface/material'

export { panelAt, type PanelHit } from './route/pointer'
export { NavRepeat, stickDir } from './route/nav'
