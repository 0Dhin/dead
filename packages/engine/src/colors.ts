/**
 * Per-client accent colours. Appearance policy, NOT wire protocol — it lived
 * in `net/protocol.ts` only because the hub happened to assign it, and that
 * accident dragged the whole wire format into every consumer that wanted a
 * player colour (the body kit's `identity.ts` among them). A solo game has no
 * protocol and still has players to colour.
 */
export const CLIENT_COLORS = [
  0x59c2ff, 0xff6a5e, 0x7dd87d, 0xffd166, 0xc792ea, 0x64e0d6, 0xf9a03f, 0xff9ff3,
]
export const colorForClient = (id: number): number =>
  CLIENT_COLORS[(id - 1) % CLIENT_COLORS.length]!
