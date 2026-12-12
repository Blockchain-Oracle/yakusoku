export function Landscape() {
  const ridge = (layer: number, base: number, amp: number) => {
    let y = base,
      points = [];
    for (let x = -10; x <= 1410; x += 3) {
      const wave = (f: number) => Math.sin(x * f + layer * 57);
      const target =
        base +
        amp *
          (0.5 * wave(0.008) +
            0.32 * wave(0.015) +
            0.15 * wave(0.034) +
            0.11 * wave(0.063) +
            0.045 * wave(0.19) +
            0.043 * wave(0.4) +
            0.035 * wave(2.09));
      y = x === -10 ? target : y * 0.33 + target * 0.67;
      points.push(x + "," + Math.round(y));
    }
    return "M-10,320L" + points.join(" ") + "L1410 320Z";
  };
  return (
    <svg className="landscape" viewBox="0 0 1400 320" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      <defs>
        <linearGradient id="sunset" x2="0" y2="1">
          <stop stopColor="#efc49e" />
          <stop offset="1" stopColor="#fff4d7" />
        </linearGradient>
        <filter id="paper">
          <feTurbulence type="fractalNoise" baseFrequency=".48" numOctaves="3" stitchTiles="stitch" />
        </filter>
      </defs>
      <path fill="url(#sunset)" d="M0 0H1400V320H0Z" />
      <circle cx="960" cy="133" r="96" fill="#fb541c" />
      {[
        ["#e3a87f", 153, 62],
        ["#d98e65", 191, 86],
        ["#ab6548", 224, 78],
        ["#8a4c36", 262, 93],
        ["#563327", 286, 76],
        ["#2b2922", 312, 91],
      ].map(([color, y, a], i) => (
        <path key={i} fill={String(color)} d={ridge(i, Number(y), Number(a))} />
      ))}
      {[
        [695, 81, 1],
        [649, 110, 0.68],
        [743, 68, 0.63],
        [672, 93, 0.5],
        [773, 91, 0.8],
        [711, 117, 0.5],
      ].map(([x, y, k]) => (
        <path
          key={x}
          transform={"translate(" + x + " " + y + ") scale(" + k + ")"}
          fill="#39251c"
          d="M0 0 Q11 -1 20 7 Q28 -1 43 -1 Q30 1 20 12 Q9 2 0 0"
        />
      ))}
      <path d="M0 0H1400V320H0Z" filter="url(#paper)" opacity=".42" style={{ mixBlendMode: "multiply" }} />
    </svg>
  );
}
export function Terrain() {
  return (
    <svg viewBox="0 0 1100 360" className="terrain" preserveAspectRatio="none" aria-hidden="true">
      <defs>
        <linearGradient id="laser">
          <stop stopColor="#f35a19" stopOpacity="0" />
          <stop offset=".44" stopColor="#fc7621" stopOpacity=".04" />
          <stop offset=".62" stopColor="#fc7621" stopOpacity=".6" />
          <stop offset="1" stopColor="#ff5400" />
        </linearGradient>
      </defs>
      {Array.from({ length: 49 }, (_, i) => (
        <path
          key={i}
          d={
            "M0 " +
            (340 + i * 2) +
            " Q280 " +
            (335 + i * 3) +
            " 440 " +
            (185 + i * 3) +
            " T760 " +
            (206 + i * 3) +
            " Q920 " +
            (358 - i * 4) +
            " 1100 " +
            (42 + i * 5)
          }
          fill="none"
          stroke="url(#laser)"
          strokeWidth=".9"
          opacity={0.95 - i / 61}
        />
      ))}
    </svg>
  );
}
