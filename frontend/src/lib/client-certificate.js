import { Capacitor, registerPlugin } from '@capacitor/core'
import { MOBILE } from './mobile.js'
import { t } from './i18n-core.ts'

let plugin
export const certificates = () => plugin ??= registerPlugin('ClientCertificate')
export const supportsCertificates = () => MOBILE && Capacitor.isNativePlatform?.() &&
  !!Capacitor.isPluginAvailable?.('ClientCertificate')
export const systemPicker = () => Capacitor.getPlatform() === 'android'

export function certificateError(code) {
  let message
  switch (code) {
    case 'expired': message = t('Client certificate (mTLS)') + ' · ' + t('Expired'); break
    case 'unavailable': message = t('Client certificate key is unavailable'); break
    case 'required': message = t('Client certificate required'); break
    case 'rejected': message = t('Client certificate rejected'); break
    case 'trust': message = t('Server certificate is not trusted'); break
    case 'hostname': message = t('Server certificate does not match the hostname'); break
    case 'invalid': message = t('Could not import certificate. Check the file and password.'); break
    case 'save': message = t('Could not save'); break
    default: code = 'tls'; message = t('Secure connection failed')
  }
  return Object.assign(new Error(message), { code: 'client-certificate', status: 0, tlsReason: code })
}

export async function usesCertificate(url) {
  if (!/^https:\/\//i.test(url) || !supportsCertificates()) return false
  try {
    const { configured } = await certificates().status({ server: new URL(url).origin })
    if (typeof configured === 'boolean') return configured
  } catch { /* An unreadable binding cannot authorize a certificate-free retry. */ }
  throw certificateError('unavailable')
}
