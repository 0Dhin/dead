import { defaultHelpText, type HelpContext } from '@schizo/client'

/** This world ships vehicles and weapons, so it owns those control hints;
 *  on foot with empty hands it delegates to the stock pawn help. (The
 *  framework default knows only the pawn's own moves — content controls
 *  live with the content, in the world folder like the rest of the look.) */
export const worldHelp = (ctx: HelpContext): string =>
  ctx.driving
    ? `W/S throttle · A/D steer · Space handbrake · Shift boost${ctx.hitched ? ' · H unhitch' : ''} · F lights · X flip upright · E exit · wheel: zoom`
    : ctx.wielding
      ? 'LMB fire · RMB aim · F light · Q holster · G throw · Space jump · Shift sprint · Ctrl crouch'
      : defaultHelpText(ctx)
