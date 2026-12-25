// The openGym watch app's settings page, shown inside the Zepp phone app: where the watch is paired
// with the user's own openGym server. The address and the code from openGym (Settings, Zepp OS
// watch, Pair a watch) go into the Zepp app's settings storage, and the Side Service trades the
// code for a watch token (app-side/index.js). In the phone's language (setting/i18n).
import { gettext } from 'i18n'

const LIME = '#A3E635'
const ON_LIME = '#0C0E12'
const QUIET = '#52525B'
const STATUS = {
  pairing: { backgroundColor: '#E8F0FF', color: '#214B85' },
  paired: { backgroundColor: '#ECF8DA', color: '#34590A' },
  failed: { backgroundColor: '#FDE8E7', color: '#9A2927' },
  unpaired: { backgroundColor: '#F1F1F4', color: '#45454D' },
}
const copy = { fontSize: '15px', lineHeight: '22px', color: QUIET }

AppSettingsPage({
  state: { server: '', code: '' },

  build (props) {
    const st = props.settingsStorage
    let status = {}
    try { status = JSON.parse(st.getItem('status') || '{}') || {} } catch (e) { status = {} }
    const paired = !!st.getItem('token') && status.state !== 'failed'
    const state = status.state === 'pairing' || status.state === 'failed' ? status.state : paired ? 'paired' : 'unpaired'
    const line = gettext(state === 'unpaired' ? 'not_paired_yet' : state).replace('{0}', status.name || 'openGym')

    const field = (key, label, extra = {}) => TextInput({
      label,
      value: st.getItem(key) || '',
      subStyle: { color: QUIET, fontSize: '14px' },
      labelStyle: { fontSize: '16px', fontWeight: '600' },
      maxLength: 200,
      onChange: v => { this.state[key] = String(v || '').trim(); if (key !== 'code') st.setItem(key, this.state[key]) },
      ...extra,
    })

    return Section({ style: { padding: '20px' } }, [
      Text({ paragraph: true, style: { ...copy, ...STATUS[state], fontWeight: '600', borderRadius: '12px', padding: '12px 16px', marginBottom: '20px' } }, line),
      View({}, [
        Text({ paragraph: true, style: { ...copy, marginBottom: '12px' } }, gettext('how')),
        field('server', gettext('server'), { placeholder: 'gym.example.com' }),
        field('code', gettext('code'), { placeholder: 'XXXX-XXXX-XXXX' }),
      ]),
      // Only for a server behind Cloudflare Access: its service token, sent with every request.
      View({ style: { marginTop: '20px', paddingTop: '16px', borderTop: '1px solid #D4D4D8' } }, [
        Text({ paragraph: true, style: { ...copy, marginBottom: '8px' } }, gettext('cf_how')),
        field('cfId', 'CF-Access-Client-Id'),
        field('cfSecret', 'CF-Access-Client-Secret'),
      ]),
      View({ style: { marginTop: '20px' } }, [
        Button({
          label: gettext('pair'),
          style: { width: '100%', borderRadius: '24px', background: LIME, color: ON_LIME, fontWeight: '700', fontSize: '17px', height: '48px' },
          onClick: () => {
            if (this.state.server) st.setItem('server', this.state.server)
            // The Side Service hears the change and redeems it (onSettingsChange).
            if (this.state.code) st.setItem('code', this.state.code)
          },
        }),
      ]),
      paired ? View({ style: { marginTop: '24px' } }, [
        Button({
          label: gettext('unpair'),
          style: { width: '100%', borderRadius: '24px', backgroundColor: STATUS.failed.backgroundColor, color: STATUS.failed.color, fontSize: '15px', height: '48px' },
          onClick: () => st.setItem('unpair', String(Date.now())),
        }),
      ]) : null,
    ].filter(Boolean))
  },
})
