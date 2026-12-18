// Link recognition runs at app startup. Keep its address independent of the Coach catalogue
// and index validators, which are needed only when the person opens or asks for a routine.
export const DEFAULT_INDEX_URL = 'https://opengym.ch/routines/index.json';
