import type { Tool } from './tool'

/**
 * The grab tool is deliberately empty: while it's active the app routes
 * LMB/F (GRAB/THROW buttons) straight into the pawn's input frame and the
 * pawn script does the actual beam/carry work. The tool object exists so
 * grab occupies a digit slot and the status line names it.
 */
export const grabTool = (): Tool => ({
  id: 'grab',
  label: 'grab',
})
