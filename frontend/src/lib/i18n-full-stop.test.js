// data-dayedit-double-period-de: a German short date ends in a full stop of its own.
import { expect, it } from 'vitest'
import { t } from './i18n-core.ts'

it('a value that ends in a full stop does not double the sentence\'s', () => {
  expect(t('Only for {0}. The routine stays as it is.', 'Di., 22. Dez.')).toBe('Only for Di., 22. Dez. The routine stays as it is.')
  expect(t('Starts {0}.', '3. Jan.')).toBe('Starts 3. Jan.')
  expect(t('Starts {0}.', '3 Jan')).toBe('Starts 3 Jan.')
  expect(t('Wait for {0}.', 'it...')).toBe('Wait for it....')
  expect(t('{0}.json', 'a.')).toBe('a..json')
  expect(t('{0} costs', '$& $1')).toBe('$& $1 costs')
})
