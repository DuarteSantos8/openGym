// Reading a barcode out of an image the user picked: the browser's way (lib/scan-web.js), the
// only one the web app has. The live camera scan is components/CameraScan.jsx.
export async function importCodeFromImage(file) {
  if (!file) return null
  return (await import('./scan-web.js')).importCodeFromImageWeb(file)
}
