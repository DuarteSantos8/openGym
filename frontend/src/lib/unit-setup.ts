export type UnitChoices = {
  unit: 'kg' | 'lb'
  measureUnit: 'cm' | 'in'
  speedUnit: 'kmh' | 'mph'
}

// Use the explicit region, not the language: English is not necessarily imperial.
export function initialUnits(locale: string): UnitChoices {
  let region: string | undefined
  try { region = new Intl.Locale(locale).region } catch { /* no useful region */ }
  return {
    unit: region === 'US' ? 'lb' : 'kg',
    measureUnit: region === 'US' ? 'in' : 'cm',
    speedUnit: region === 'US' || region === 'GB' ? 'mph' : 'kmh',
  }
}
