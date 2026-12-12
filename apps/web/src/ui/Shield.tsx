/** Interstate route marker, drawn to the standard proportions. */
export function InterstateShield({ route, size = 28 }: { route: string; size?: number }) {
  const outline = 'M20 2.2C16 4.6 11.4 5 7.2 3.2 4.6 6.4 2 11 2 16.6 2 27.4 10.4 34 20 38c9.6-4 18-10.6 18-21.4 0-5.6-2.6-10.2-5.2-13.4C28.6 5 24 4.6 20 2.2Z'
  return <svg className="shield" width={size} height={size} viewBox="0 0 40 40" role="img" aria-label={`Interstate ${route}`}>
    <path d={outline} fill="#fff" />
    <g transform="translate(20 20) scale(.91) translate(-20 -20)">
      <path d={outline} fill="#1d4f91" />
      <path d="M3.4 12.2C4.2 8.6 5.6 5.6 7.2 3.2 11.4 5 16 4.6 20 2.2c4 2.4 8.6 2.8 12.8 1 1.6 2.4 3 5.4 3.8 9Z" fill="#b01c2e" />
      <path d="M3.2 12.2h33.6v1.7H3.2z" fill="#fff" />
    </g>
    <text x="20" y="28.4" textAnchor="middle" fill="#fff" fontSize={route.length > 2 ? 12 : 15.5} fontWeight="800">{route}</text>
  </svg>
}

/** The route marker for a road name, when the name carries an Interstate number. */
export function RoadShield({ road, size }: { road: string; size?: number }) {
  const route = /\bI[- ]?(\d{1,3})\b/.exec(road)?.[1]
  return route ? <InterstateShield route={route} size={size} /> : null
}
