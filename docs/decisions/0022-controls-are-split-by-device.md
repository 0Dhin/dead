# 0022 — Controls are split by device, behind a sub-tab strip

**Status:** accepted · 2026-08-15
**Supersedes:** the "both devices on one row" note in `menu/shell.view.ts`

## Context

Control configuration lived in two rail categories that did not divide along
any line a player would draw:

- **Controls** — a "Look" group (sensitivity, invert Y) sitting beside a
  "Gamepad" group (deadzone, curve, aim assist, rumble, stick centring), with
  nothing saying which half applied to what.
- **Keybinds** — one row per action, each printing BOTH devices' glyphs
  (`W · L Stick ↑`).

So a controller player hunting for their deadzone scrolled past mouse settings
to find it, and a keyboard player read a pad glyph on every bind row they would
never press. Worse, a rebind took **whatever you pressed next** — which is
ambiguous by construction when the row belongs to both devices at once.

### The decision this reverses

The rebind painter carried an explicit argument against splitting:

> *"BOTH devices on one row. A row that showed only the device you happen to be
> holding cannot show you that you have just overwritten the other one… Two
> glyphs also keep the row count where it is — splitting Keybinds into a
> keyboard list and a pad list would lean harder on the windowing than the
> information is worth."*

Both halves expired, and it is worth recording that they expired rather than
editing quietly past them:

1. **Overwriting is no longer possible.** `Bindings.rebind()` replaces per
   device CLASS, and since ADR 0021's review it also preserves stick bindings a
   capture could not have produced. The two devices' bindings for a verb are
   independent, so a one-device row hides nothing.
2. **The row-count claim was wrong on inspection.** 38 bindable actions: one
   page of 38 two-glyph rows becomes two pages of 38 one-glyph rows. The
   PER-PAGE count is unchanged. And the windowing it worried about was fixed
   first — the wheel had been dead behind a pointer-lock gate, and now works,
   moves three rows a notch, and the thumb drags.

## Decision

**One page per device, behind a sub-tab strip inside Controls.** Keybinds is
deleted and folded in.

### The strip is a fourth focus region, and it costs almost nothing

`packages/ui/src/layout/focus.ts` derives neighbours **geometrically** —
*"Grouping only affects WRAPPING"*. So a row of rects laid above the content
gets Up to the tabs, Down to the rows and Left/Right within itself for free,
and the group name only decides that running off the last segment wraps to the
first. `tabs.view.ts`'s header warns that *"a second focus graph is a second
chance to strand a control"*, and that warning still stands: this is not a
second graph, it is three more nodes in the one that exists. `ui-layout.test.ts`
asserts no dead ends with the strip present, at every window size.

`withSubtabs` is a separate function rather than part of `menuChrome` because
most categories have no strip: a chrome that always reserved the band would put
a permanent empty gap above every other page to avoid a reflow that only ever
happens when the player deliberately changes category.

### The strip opens on the device in your hands

`MenuShell.frame` already receives the active `DeviceKind`, so Controls opens on
Gamepad for a pad player. Matched against the page's own LABEL rather than an
index, because the shell knows nothing about what a page holds — a category
whose pages are not devices matches nothing and opens on its first, which is the
right answer. Seeded ONCE per category (`subSeeded`): after the player has
chosen a page, brushing the mouse must not take it back.

### Sensitivity splits; Invert Y does not

They already scaled different baselines (`SENSITIVITY` 0.0023 for a mouse,
`DEFAULT_LOOK_RATE` 2.6 for a stick), so one slider was always doing two jobs —
and a player who fixed their aim on one device broke it on the other with
nothing on screen to say so. `InputController` gains `padSens` beside
`lookSens`.

Invert Y stays ONE control object, shown on both pages, because inverting is a
fact about the player rather than about the instrument. Sharing the object
rather than declaring it twice is what guarantees the two cannot drift into two
settings — which is why the "unique control id" test became per-PAGE rather than
global. A global rule would have been asserting the opposite of the design.

**The existing `input.lookSens` key stays the MOUSE one.** Renaming it would be
tidier and would silently revert every existing player to the default — the
orphaned-override rule from ADR 0021's risk list, applied to a setting.

### A row owns one device, and so does its capture

`Control`'s rebind variant carries a `device`. The row shows that device's
glyph; the capture accepts only that device's input. A pad's triggers rest near
zero rather than at it, so an unlocked capture on the keyboard page could be
completed by a controller sitting untouched on a desk.

**Escape cancels on both pages.** It is the one key that can never be bound, and
on the pad page it is the only cancel a keyboard owner has — leaving them the
5 s timeout would be worse than what this replaced. The countdown is drawn only
for a pad capture, because that timeout is the pad's own reason for existing
(`CAPTURE_TIMEOUT`); printing a deadline on a keyboard row that ends on any key
would be a number that never moves.

**Restore is per device too** (`Bindings.resetDevice`). One global restore
appearing on both pages would be two rows doing the same thing, which is exactly
the ambiguity the split removes.

### Every verb appears on both pages

Including ones with no binding for that device — `reachIn` is pad-only, the
digit slots keyboard-only. They read `Unbound` and can be bound. Hiding a row
because it has no binding is what makes the missing binding unaddable.

## Addendum — selection follows focus on the strip, and one bug it exposed

**Arriving on a sub-tab shows it**, exactly as arriving on a rail category
does. The top tab bar deliberately needs a confirm because switching tabs is
the bigger move; a two-segment strip inside one page is the smaller one, and
making a pad player press A after navigating to it buys nothing.

**The strip also exposed a latent bug in the row windowing, and it was
controller-only.** A pad navigates BY FOCUS, so it can only scroll a list from
the edge of the window — while the wheel moves the offset directly and never
consults focus. The edge test read *"scroll when focus is on the LAST VISIBLE
row"*, and a group HEADING cannot hold focus. The Gamepad page opens with eight
headings; its eleventh row is "Aim assist", so on a desktop window the deepest
focus could reach was the tenth, the test never fired, and two thirds of the
page was unreachable on a pad while a mouse scrolled it fine.

`revealNext` takes a focusable predicate and scrolls to REVEAL the next
focusable row rather than stepping one at a time. The lesson generalises past
this menu: **a rule about "the edge of a list" must mean the edge a CURSOR can
reach**, and any UI where one device moves the cursor and another moves the
content will hide that difference from whichever device you tested with.

## Consequences

- **The rail is five entries, not six.** Keybinds is gone and nothing replaced
  it — a category that merely moved would have been a rename.
- **A Controls page is long** — 46 rows on Keyboard & Mouse, 57 on Gamepad,
  counting the group headings. Fine, and the reason the scrolling work had to
  land first (and the reason the pad-scroll bug in the addendum mattered).
- **`Category` is now `groups` OR `pages`**, both optional, so neither has to be
  written as an empty array it does not mean. A category with ONE page would be
  a strip with one segment, which is furniture — those keep using `groups`.
- **The strip is a general mechanism**, not a Controls feature. Any category
  that grows a second page of the same kind of thing can use it, and the device
  seeding degrades to "open on the first page" for pages that are not devices.
