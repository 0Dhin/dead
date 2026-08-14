/**
 * `@schizo/engine/net` — the wire. Deliberately NOT re-exported from the
 * engine's main barrel: a solo game imports `@schizo/engine` and must not
 * receive a byte of protocol, state encoding, or op scheduling. Only the
 * client session, the hub, and net tooling import from here.
 */
export { NetDriver, type ScheduledOp } from './driver'
export * from './protocol'
export * from './state'
