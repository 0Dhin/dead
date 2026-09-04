import type { Node } from 'three/webgpu'

/**
 * The one cast seam for TSL's typing gaps: `mix`, `varying` and a uniform
 * array's element come back `unknown`-typed while the runtime nodes are the
 * same objects. Shared by the landscape's view files so each does not grow
 * its own copy (`froxel.view.ts` and `post.view.ts` predate this and keep
 * theirs).
 */
export const asFloat = (n: unknown): Node<'float'> => n as Node<'float'>
export const asVec2 = (n: unknown): Node<'vec2'> => n as Node<'vec2'>
export const asVec3 = (n: unknown): Node<'vec3'> => n as Node<'vec3'>
export const asVec4 = (n: unknown): Node<'vec4'> => n as Node<'vec4'>
