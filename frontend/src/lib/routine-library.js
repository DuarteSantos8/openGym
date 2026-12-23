// Offline-only build: online community routine discovery is unavailable.
export const indexUrl = () => null
export const communityEntries = async () => []
export const allEntries = async () => []
export const routineHits = async () => []
export const importBundle = async () => { throw new Error('Community routine downloads are unavailable offline') }
export function _resetLibrary() {}
