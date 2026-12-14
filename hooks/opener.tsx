import type { ClientModule } from 'claude-code'

// The Chat Manager button in the chat's bottom-right corner: a white "☰" on
// a dark, rounded fill that turns to the accent under the pointer. A click
// posts to the hooks module, which opens or closes the pane.

// isSlim: the gutter beside the message box is narrow, so no inner padding.
type Props = { isFramed: boolean; isSlim?: boolean }
type State = { isHover: boolean }

const WHITE = '#ffffff'
const FILL = '#3a3936'
const ACCENT = '#d97757'

const Opener: ClientModule<Props, State> = (props, surface) => {
  const { Box, Text } = surface.elements
  const isLit = surface.state?.isHover ?? false

  // Acts on the press itself, so it needs no state carried between events.
  surface.onPointer(event => {
    if (event.type === 'enter') {
      surface.setState({ isHover: true })
    } else if (event.type === 'leave') {
      surface.setState({ isHover: false })
    } else if (event.type === 'down' && event.button === 'left') {
      surface.post({ action: 'toggle' })
    }
  })

  const glyph = (
    <Text color={WHITE} weight="semibold">
      ☰
    </Text>
  )

  // The desktop draws a thin round border, so a filled, bordered box reads as
  // a small round button there. The terminal gets the glyph alone.
  return props.isFramed ? (
    <Box
      paddingX={props.isSlim ? 0 : 1}
      borderStyle="round"
      borderColor={isLit ? ACCENT : FILL}
      backgroundColor={isLit ? ACCENT : FILL}
    >
      {glyph}
    </Box>
  ) : (
    <Box paddingX={1}>{glyph}</Box>
  )
}

export default Opener
