import { Component } from 'react'

/**
 * For what is drawn over the app rather than in it (App.jsx: the tour, the seasonal layer, Your
 * year). They sit outside the screen's own boundary, and an error with no boundary above it takes
 * the whole app off the page: a file of theirs that could not be fetched left a white screen.
 * One that fails is simply not there. `onFail` closes whatever had opened it.
 */
export default class LayerBoundary extends Component {
  constructor(props) { super(props); this.state = { failed: false } }
  static getDerivedStateFromError() { return { failed: true } }
  componentDidCatch(err) { console.error('openGym layer error:', err); this.props.onFail?.() }
  render() { return this.state.failed ? null : this.props.children }
}
