// 5x7 dot-matrix glyphs, one hex byte per column, least significant bit at the top.
const GLYPHS: Record<string, string> = {
  A: '7e1111117e', B: '7f49494936', C: '3e41414122', D: '7f4141221c', E: '7f49494941', F: '7f09090901',
  G: '3e4149497a', H: '7f0808087f', I: '00417f4100', J: '2040413f01', K: '7f08142241', L: '7f40404040',
  M: '7f020c027f', N: '7f0408107f', O: '3e4141413e', P: '7f09090906', Q: '3e4151215e', R: '7f09192946',
  S: '4649494931', T: '01017f0101', U: '3f4040403f', V: '1f2040201f', W: '3f4038403f', X: '6314081463',
  Y: '0708700807', Z: '6151494543', 0: '3e5149453e', 1: '00427f4000', 2: '4261514946', 3: '2141454b31',
  4: '1814127f10', 5: '2745454539', 6: '3c4a494930', 7: '0171090503', 8: '3649494936', 9: '064949291e',
  '-': '0808080808', '.': '0060600000', '/': '2010080402', ':': '0036360000', '&': '3649552250',
}
export const COLUMNS = 21

/** Uppercase, strip what the sign cannot show, and break at a word when the line is too long. */
export function signLine(text: string): string {
  const clean = [...text.toUpperCase()].map(c => c === ' ' || GLYPHS[c] ? c : ' ').join('').replace(/\s+/g, ' ').trim()
  if (clean.length <= COLUMNS) return clean
  const cut = clean.slice(0, COLUMNS + 1).lastIndexOf(' ')
  return clean.slice(0, cut > 8 ? cut : COLUMNS).trim()
}

/** Lit dots as [column, row], centred on a board COLUMNS characters wide. */
export function litDots(line: string): [number, number][] {
  const dots: [number, number][] = []
  const start = Math.floor((COLUMNS * 6 - line.length * 6) / 2)
  ;[...line].forEach((char, i) => {
    const glyph = GLYPHS[char]
    if (!glyph) return
    for (let x = 0; x < 5; x++) {
      const column = parseInt(glyph.slice(x * 2, x * 2 + 2), 16)
      for (let y = 0; y < 7; y++) if (column & (1 << y)) dots.push([start + i * 6 + x, y])
    }
  })
  return dots
}
