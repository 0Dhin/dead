import { CLIPS as SHIPPED, REST, type Clip, type RestBone } from '../../../content/creatures/clip'

/**
 * WHAT THE CLIP VIEWER HAS TO LOOK AT — the shipped table, plus the survey
 * table when somebody has baked one.
 *
 * Two tables exist because surveying and shipping are different questions.
 * `content/creatures/clip-table.ts` is sim domain and inside the CONTENT stamp,
 * so a clip nothing reads still weights the stamp, churns it on every re-bake,
 * and rides into the bundle — which is why it holds the twelve a consumer
 * wants and not the bank's 116. But you cannot decide whether a clip is worth
 * shipping from its name and frame count, so:
 *
 *   CLIP_BAKE_SURVEY=1 npx vitest run site/test/clip-bake.test.ts
 *
 * writes all 116 to `clip-bank.gen.ts` beside this file, gitignored. Look at
 * everything, ship what earns it.
 *
 * The survey is loaded through `import.meta.glob` rather than a bare dynamic
 * import for one reason: a bare `import('./clip-bank.gen')` is a hard build
 * error when the file is absent, and it is absent on every fresh clone. The
 * glob resolves to an empty object instead, so the tool boots on the twelve
 * shipped clips and simply says so.
 */

export interface BankEntry {
  name: string
  clip: Clip
  /** True when this clip is in the shipped table — i.e. the game can use it
   *  today. The distinction is the whole point of the survey: it separates
   *  "we have this" from "we could have this". */
  shipped: boolean
  group: string
}

/**
 * Rough subject grouping, from the clip name. 116 clips in one flat dropdown
 * is not a list anyone can think with, and the bank's names are consistent
 * enough that a prefix match beats hand-maintaining a table that would go
 * stale the moment somebody bakes a new one.
 *
 * Order matters: `ZombieWalk` must read as Zombie, not Locomotion.
 */
const GROUPS: [RegExp, string][] = [
  [/^zombie/i, 'Zombie'],
  [/pistol|shoot|reload/i, 'Gun'],
  [/sword|shield|melee|punch|fighting|defend/i, 'Melee'],
  [/walk|jog|run|sprint|crouch|slide|swim|fly|levitate|grind/i, 'Locomotion'],
  [/jump|air|roll|backflip|ninja/i, 'Air'],
  [/sit|driv/i, 'Seated'],
  [/idle|meditate|sleep|shiver|tired|kneel|lay|dizzy|pushup/i, 'Idle & downed'],
  [/dance|bow|victory|angry|confus|reject|nod|talk|listen/i, 'Emote'],
  [/hit|death|die/i, 'Reaction'],
  [/farm|tree|spell|chest|consume|pickup|throw|thow|push|fixing|power|action/i, 'Prop & misc'],
]

const groupOf = (name: string): string => GROUPS.find(([re]) => re.test(name))?.[1] ?? 'Other'

/** The survey table, or nothing. Vite inlines this at build time. */
const surveyed = Object.values(
  import.meta.glob<{ CLIP_TABLE: Record<string, Clip>; CLIP_REST: Record<string, RestBone> }>(
    './clip-bank.gen.ts',
    { eager: true },
  ),
)[0]

export const hasSurvey = surveyed !== undefined

/**
 * The rest pose to build the skeleton from.
 *
 * Both tables carry one and they describe the same skeleton — the bake emits
 * it from the same GLB. Preferring the survey's is not arbitrary: if somebody
 * ever surveys a DIFFERENT source bank, its clips are stated in ITS rest, and
 * posing them through the shipped one would silently produce a twisted
 * skeleton rather than an error.
 */
export const restPose: Readonly<Record<string, RestBone>> = surveyed?.CLIP_REST ?? REST

export function loadBank(): BankEntry[] {
  const shipped = new Set(Object.keys(SHIPPED))
  const all: Record<string, Clip> = { ...(surveyed?.CLIP_TABLE ?? {}), ...SHIPPED }
  return Object.entries(all)
    .map(([name, clip]) => ({ name, clip, shipped: shipped.has(name), group: groupOf(name) }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.name.localeCompare(b.name))
}
