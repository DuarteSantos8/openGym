// No server connection state is displayed in the offline-only APK.
export const PENDING_GRACE_MS = 5000
export const showsConnection = () => false
export const showsLocalLine = () => false
export const usePendingWaited = () => false
export const useConnectionTrouble = () => false
export default function SyncBanner() { return null }
