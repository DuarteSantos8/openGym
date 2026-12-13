import copy from './billing-copy.json' with { type: 'json' }

export const billingCopy = locale => copy[locale]
