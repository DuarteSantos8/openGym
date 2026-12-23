// The offline APK contains no model providers, AI jobs, or remote Coach endpoints.
// Compatibility exports remain for pre-existing local settings and workout controls.
const unavailable = () => Promise.reject(new Error('AI Coach is not included in the offline APK'))
export const awaitedJob = () => null
export const settleAwaited = () => {}
export const coachVia = () => 'off'
export const isDeclined = e => e?.code === 'declined'
export const ensureAiConsent = unavailable
export const agreeCadence = unavailable
export const recheckCadence = async () => {}
export const adoptCadence = async () => {}
export const coachStatus = async () => ({ job: null, pending: null, enabled: false })
export const requestReview = unavailable
export const requestPlan = unavailable
export const refinePlan = unavailable
export const requestDebrief = unavailable
export const askCoach = unavailable
export const requestAdapt = unavailable
export const scheduledReview = async () => null
export const scheduledNotice = async () => null
export const cohortStats = async () => ({ ok: false, enabled: false })
export const setCohortShare = async () => ({ ok: false, enabled: false })
export const resolvePending = unavailable
export const forgetCoach = async () => ({ ok: true })
export const disclosure = async () => ({ enabled: false })
export const JOB_ERRORS = { off: 'AI Coach is not included in the offline APK' }
export const BYOK_ERRORS = JOB_ERRORS
export const jobErrorText = () => JOB_ERRORS.off
export const useCoachStatus = () => ({ job: null, pending: null, enabled: false, loading: false, refresh: coachStatus })
