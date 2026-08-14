import { qAxisAngle, qMul, type Q4 } from '@schizo/engine'

/**
 * The weapon kit: the little that's genuinely shared across hand-held guns —
 * the gunmetal palette, the two hand-socket grip orientations, and the drop
 * toss speed. Everything else (aim geometry, recoil, the pin poses, the prim
 * skins) is per-weapon feel, owned by the item's own file.
 */

// Gunmetal palette: stainless slide over a black frame — the classic two-tone.
export const STEEL = 0x9aa1a8
export const STEEL_DARK = 0x565e66
export const BLACK = 0x22262b
export const BLACK_DEEP = 0x17191c

// Right-hand pistol socket: the cyclic axis permutation (x→y→z→x, the 120°
// turn about [1,1,1]) maps hand→gun as palm→left face, fingertips→forward,
// thumb→up — i.e. a right hand wrapped on the grip — then a small x-tilt
// follows the handle's rake. Shared by every gun's primary grip.
export const PISTOL_GRIP_ROT: Q4 = qMul(qAxisAngle([1, 0, 0], -0.2), [0.5, 0.5, 0.5, 0.5])
// Support (left) hand: the MIRROR of the primary grip across the gun's sagittal
// plane (negate y,z) — a left hand cupping the OTHER side of the grip, not the
// right-hand orientation copied onto the left (which lands palm-up).
export const PISTOL_SUPPORT_ROT: Q4 = [PISTOL_GRIP_ROT[0], -PISTOL_GRIP_ROT[1], -PISTOL_GRIP_ROT[2], PISTOL_GRIP_ROT[3]]

/** Drop/toss launch speed (F) — the rifle scales it down for its heft. */
export const TOSS_SPEED = 9
