// Vite asset imports used by view files (client manifest only — the sim
// manifest never imports views, so node stays asset-free).
declare module '*.glb?url' {
  const url: string
  export default url
}
declare module '*.wav?url' {
  const url: string
  export default url
}
declare module '*.mp3?url' {
  const url: string
  export default url
}
declare module '*.vrm?url' {
  const url: string
  export default url
}
