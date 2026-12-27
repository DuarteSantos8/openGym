// Where the tab bar stands: on the right edge when the screen is wider than it is tall and
// narrower than a computer's: a phone turned sideways, a foldable's wide screen. There the bottom
// bar took height the page did not have to spare, and the right edge had nothing on it. From
// 1000px up the computer layout keeps its floating bar at the bottom.
export const WIDE_QUERY = '(min-aspect-ratio: 1/1) and (max-width: 999px)'

// A right edge this wide is not a camera cutout (an iPhone on its side keeps about 60px there):
// it is a column the system writes the time and the battery in, as the iPhone Duo's closed screen
// does (about 80px, the status block about 150px tall). There the tab bar is that column, its
// icons below the status block (index.css body.tabbar-status), instead of a bar beside it.
export const STATUS_COLUMN_MIN = 70

export const statusColumn = (rightInset: number | null | undefined): boolean => Number(rightInset) >= STATUS_COLUMN_MIN

/** Whether the tabs stand on the side: a wide screen, or that column, which the iPhone Duo closed
 *  and held upright has too, though it is taller than it is wide. */
export const tabsOnSide = (wide: boolean, rightInset: number): boolean => !!wide || statusColumn(rightInset)
