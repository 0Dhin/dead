import { defaultHelpText, type HelpContext } from '@schizo/client'

/**
 * This world ships vehicles and weapons, so it owns those control hints; on
 * foot with empty hands it delegates to the stock pawn help. (The framework
 * default knows only the pawn's own moves — content controls live with the
 * content, in the world folder like the rest of the look.)
 *
 * EVERY PROMPT IS A GLYPH, never a key name (ADR 0021). This file used to
 * read `'W/S throttle · A/D steer · Space handbrake'`, which was a second copy
 * of the control scheme with nothing keeping it honest: it went wrong the
 * moment anybody rebound anything, and it told a player holding a controller
 * to press Space. `ctx.glyph` asks the live binding table for the input that
 * actually does the thing, on the device actually in their hands — so these
 * lines cannot drift, and the pad reads its own buttons.
 */
export const worldHelp = (ctx: HelpContext): string => {
  const g = ctx.glyph
  // A WHEELCHAIR is driven with hands, not pedals, so almost none of the car
  // line below is true of it: there is no throttle, no steering rack, no
  // lights and no horn (ADR 0095). Keyed off the def name the app now hands
  // over, because "driving" stopped being one verb the day a second kind of
  // vehicle shipped.
  if (ctx.driving && ctx.drivingDef === 'wheelchair') {
    return [
      `${g('throttle')}/${g('brake')} push`,
      `${g('steerLeft')}/${g('steerRight')} turn`,
      `${g('pushLeft')}/${g('pushRight')} one rim`,
      `${g('handbrake')} hop / hold to grab`,
      `${g('boost')} heave`,
      `${g('lean')} wheelie`,
      `${g('flipUpright')} right it`,
      `${g('exitVehicle')} out`,
    ].join(' · ')
  }
  if (ctx.driving) {
    return [
      `${g('throttle')}/${g('brake')} drive`,
      `${g('steerLeft')}/${g('steerRight')} steer`,
      `${g('handbrake')} handbrake`,
      `${g('boost')} boost`,
      ...(ctx.hitched ? [`${g('unhitch')} unhitch`] : []),
      `${g('headlights')} lights`,
      `${g('horn')} horn`,
      `${g('flipUpright')} flip`,
      `${g('exitVehicle')} exit`,
    ].join(' · ')
  }
  if (ctx.wielding) {
    return [
      `${g('fire')} fire`,
      `${g('aim')} aim`,
      `${g('lights')} light`,
      `${g('holster')} stow`,
      `hold ${g('dropItem')} drop`,
      `${g('throwItem')} throw`,
      `${g('jump')} jump`,
      `${g('sprint')} sprint`,
    ].join(' · ')
  }
  return defaultHelpText(ctx)
}
