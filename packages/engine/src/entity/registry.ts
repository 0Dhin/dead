import type { EntityDef, PrefabData } from './def'

export class Registry {
  private defs = new Map<string, EntityDef>()
  /** Runtime (save-as-prefab) defs — the serializable subset, for export. */
  private runtime = new Map<string, PrefabData>()

  register(name: string, def: EntityDef): void {
    if (this.defs.has(name)) throw new Error(`entity def already registered: ${name}`)
    this.defs.set(name, def)
  }

  /**
   * Register a runtime def (defineDef op / baseline import). Idempotent:
   * op replay after a baseline import re-sees defs that arrived in the
   * WorldState — silently keep the first registration.
   */
  registerRuntime(name: string, data: PrefabData): void {
    if (this.defs.has(name)) return
    this.defs.set(name, { parts: data.parts, joints: data.joints })
    this.runtime.set(name, data)
  }

  has(name: string): boolean {
    return this.defs.has(name)
  }

  get(name: string): EntityDef {
    const def = this.defs.get(name)
    if (!def) throw new Error(`unknown entity def: ${name}`)
    return def
  }

  names(): string[] {
    return [...this.defs.keys()]
  }

  runtimeDefs(): Record<string, PrefabData> {
    return Object.fromEntries(this.runtime)
  }
}
