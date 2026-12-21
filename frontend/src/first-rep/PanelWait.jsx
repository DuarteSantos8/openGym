import { BrandMark } from '../components/BrandLogo.jsx'

// What the sign-in panel shows while the app is still on its way: the same mark, in the same
// place, that the app itself shows before its store is ready.
export default function PanelWait() {
  return (
    <div style={{ paddingTop: '44vh', display: 'flex', justifyContent: 'center' }}>
      <BrandMark height={28} />
    </div>
  )
}
