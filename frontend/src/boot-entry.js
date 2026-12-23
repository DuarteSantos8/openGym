// Load an installed catalogue before the application creates its exercise indexes.
async function start() {
  if (import.meta.env.VITE_EXTERNAL_CATALOGUE === '1') {
    const { loadExternalCatalogue } = await import('./lib/external-catalogue.js')
    await loadExternalCatalogue()
  }
  await import('./main.jsx')
}
start().catch(error => {
  console.error(error)
  window.dispatchEvent(new ErrorEvent('error', { message: String(error) }))
})
