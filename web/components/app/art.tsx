export function Cardano() {
  return (
    <svg width="23" height="23" viewBox="-12 -12 24 24" fill="currentColor" aria-hidden="true">
      {[
        [3.3, 6, 1.45, 0],
        [6.3, 6, 1, 30],
        [8.4, 12, 0.78, 15],
        [10.7, 6, 0.64, 0],
        [10, 6, 0.58, 30],
      ].map(([r, n, size, phi], k) => (
        <g key={k}>
          {Array.from({ length: n }, (_, i) => (
            <circle key={i} cy={r} r={size} transform={'rotate(' + (phi + (i * 360) / n) + ')'} />
          ))}
        </g>
      ))}
    </svg>
  )
}
export function Art({ name, alt = '', className = '' }: { name: string; alt?: string; className?: string }) {
  return <img alt={alt} className={'art ' + className} draggable={false} src={'/art/' + name + '.webp'} />
}
