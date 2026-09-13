import type { ComputeNode } from 'three/webgpu'
import type { View } from './view'
import { yieldWarmWork } from './warm-batches'

/** Content submits through the view so startup can prepare CPU state without
 * flooding the shared browser GPU process with first-use compute pipelines. */
export function computeView(view: View, nodes: ComputeNode | ComputeNode[]): void {
  if (view.compute) view.compute(nodes)
  else view.renderer.compute(nodes)
}

export class PreparedComputes {
  private holding = false
  private readonly pending: ComputeNode[] = []

  constructor(
    private readonly execute: (nodes: ComputeNode | ComputeNode[]) => void,
    private readonly finished: () => Promise<void>,
    private readonly yieldWork: () => Promise<void> = yieldWarmWork,
  ) {}

  readonly submit = (nodes: ComputeNode | ComputeNode[]): void => {
    if (!this.holding) { this.execute(nodes); return }
    if (Array.isArray(nodes)) this.pending.push(...nodes)
    else this.pending.push(nodes)
  }

  begin(): void { this.holding = true }

  async flush(): Promise<number> {
    // Preserve dispatch order, including resets, writes and counter copies.
    // A native sync pipeline call returns before driver compilation is done;
    // wait for submitted GPU work before scheduling another compute node.
    const count = this.pending.length
    try {
      for (const node of this.pending) {
        await this.yieldWork()
        this.execute(node)
        await this.finished()
      }
    } finally {
      this.cancel()
    }
    return count
  }

  cancel(): void {
    this.pending.length = 0
    this.holding = false
  }
}
