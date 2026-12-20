import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core'
import { MOBILE } from './mobile.js'
import { t } from './i18n-core.ts'

type Server = { server: string }
type Transfer = { id: string }
export type CertificateInfo = {
  subject?: string
  issuer?: string
  expires?: number
  problem?: string
}
export type Chunk = { body: string, more: boolean }
type NativeRequest = Transfer & {
  url: string
  method: string
  headers?: Record<string, string>
  body?: string
  binary?: string
  download?: boolean
  max?: number
}

interface CertificatePlugin {
  status(options: Server): Promise<{ configured: boolean }>
  details(options: Server): Promise<CertificateInfo>
  install(): Promise<void>
  select(options: Server & { passwordLabel: string, cancelLabel: string, importLabel: string }): Promise<void>
  clear(options: Server): Promise<void>
  append(options: Transfer & { data: string }): Promise<void>
  request(options: NativeRequest): Promise<Chunk & { status: number, headers: Record<string, string> }>
  read(options: Transfer): Promise<Chunk>
  cancel(options: Transfer): Promise<void>
  addListener(event: 'transfer', callback: (event: Transfer & { bytes: number }) => void): Promise<PluginListenerHandle>
}

let plugin: CertificatePlugin | undefined
export const certificates = () => plugin ??= registerPlugin<CertificatePlugin>('ClientCertificate')
export const supportsCertificates = () => MOBILE && Capacitor.isNativePlatform?.() &&
  !!Capacitor.isPluginAvailable?.('ClientCertificate')
export const systemPicker = () => Capacitor.getPlatform() === 'android'

export function errorCode(error: unknown): string | undefined {
  return error && typeof error === 'object' && 'code' in error && typeof error.code === 'string' ? error.code : undefined
}

export function certificateError(code: string | undefined) {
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

export async function usesCertificate(url: string) {
  if (!/^https:\/\//i.test(url) || !supportsCertificates()) return false
  try {
    const { configured } = await certificates().status({ server: new URL(url).origin })
    if (typeof configured === 'boolean') return configured
  } catch { /* An unreadable binding cannot authorize a certificate-free retry. */ }
  throw certificateError('unavailable')
}
