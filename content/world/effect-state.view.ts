/** Resources detached from an effect while another preset is active. */
export interface EffectState {
  restore(): void
  dispose(): void
}
