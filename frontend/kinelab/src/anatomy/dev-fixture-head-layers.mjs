const HIDDEN = Object.freeze({ visible: false, matrix: null, layers: Object.freeze([]) });

/**
 * This fixture admits no Head assets. It ignores caller input and returns the
 * immutable hidden frame.
 */
export function applyFixtureHeadLayers(_input) {
  return HIDDEN;
}
