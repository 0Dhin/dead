// view.ts may import entity.ts (that direction is safe — views key off sim
// data); the builder assembles def+view together, so the view lives there.
import { view } from './entity'

export default view
