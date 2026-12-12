// The design tuner: surfaces, accents, project colours and backgrounds as data.
// tunerCss() turns a pick into CSS variables; the preview stores the CSS so the next load paints it before first frame.

export type Mode = "light" | "dark";

type Vars = {
  paper: string;
  raised: string;
  sheet: string;
  sunken: string;
  hairline: string;
  ink: string;
  ink2: string;
  ink3: string;
  inkFaint: string;
  dot: string;
  dotEmpty: string;
  onPrimary: string;
};

export type Surface = { id: string; name: string; note: string; vars: Vars; duo?: boolean };

export const LIGHT: Surface[] = [
  {
    id: "paper",
    name: "Paper",
    note: "Warm paper and ink (the first proposal)",
    vars: { paper: "#EDECEA", raised: "#F8F7F5", sheet: "#FFFFFF", sunken: "#E4E2DE", hairline: "#D2D1CD", ink: "#111111", ink2: "#5F5E5B", ink3: "#6B6A66", inkFaint: "#8A8984", dot: "#4A4945", dotEmpty: "#D2D1CD", onPrimary: "#F8F7F5" },
  },
  {
    id: "snow",
    name: "Snow",
    note: "Pure white, crisp grey lines",
    vars: { paper: "#FFFFFF", raised: "#F6F6F7", sheet: "#FFFFFF", sunken: "#EFEFF1", hairline: "#E4E4E7", ink: "#0A0A0B", ink2: "#52525B", ink3: "#61616A", inkFaint: "#A1A1AA", dot: "#3F3F46", dotEmpty: "#E4E4E7", onPrimary: "#FAFAFA" },
  },
  {
    id: "fog",
    name: "Fog",
    note: "Cool grey page, white panels",
    vars: { paper: "#F1F2F4", raised: "#FAFAFB", sheet: "#FFFFFF", sunken: "#E6E8EB", hairline: "#D9DBE0", ink: "#0B0C0F", ink2: "#4B4E57", ink3: "#5C5F69", inkFaint: "#9A9DA6", dot: "#3A3D45", dotEmpty: "#D9DBE0", onPrimary: "#F7F8FA" },
  },
  {
    id: "mist",
    name: "Mist",
    note: "A blue cast, like cold glass",
    vars: { paper: "#ECEFF6", raised: "#F6F8FC", sheet: "#FFFFFF", sunken: "#E1E6F0", hairline: "#D0D7E4", ink: "#0B1020", ink2: "#475066", ink3: "#566076", inkFaint: "#94A0B6", dot: "#33405C", dotEmpty: "#D0D7E4", onPrimary: "#F6F8FC" },
  },
  {
    id: "duo",
    name: "Duo",
    note: "Light pages under a dark top and cover",
    duo: true,
    vars: { paper: "#F1F2F4", raised: "#FAFAFB", sheet: "#FFFFFF", sunken: "#E6E8EB", hairline: "#D9DBE0", ink: "#0B0C0F", ink2: "#4B4E57", ink3: "#5C5F69", inkFaint: "#9A9DA6", dot: "#3A3D45", dotEmpty: "#D9DBE0", onPrimary: "#F7F8FA" },
  },
];

export const DARK: Surface[] = [
  {
    id: "ink",
    name: "Ink",
    note: "Warm near-black (the one you liked)",
    vars: { paper: "#121211", raised: "#1B1B1A", sheet: "#222220", sunken: "#0B0B0A", hairline: "#2E2D2B", ink: "#EDECEA", ink2: "#A6A49F", ink3: "#8E8C87", inkFaint: "#6B6A66", dot: "#BDBBB5", dotEmpty: "#2E2D2B", onPrimary: "#121211" },
  },
  {
    id: "midnight",
    name: "Midnight",
    note: "Blue-black, deep",
    vars: { paper: "#0A0C12", raised: "#121621", sheet: "#181D2A", sunken: "#06080C", hairline: "#232A3A", ink: "#E8ECF5", ink2: "#A3ABBD", ink3: "#8A93A6", inkFaint: "#5E677A", dot: "#B7C0D3", dotEmpty: "#232A3A", onPrimary: "#0A0C12" },
  },
  {
    id: "graphite",
    name: "Graphite",
    note: "Neutral grey, softer",
    vars: { paper: "#18181B", raised: "#202024", sheet: "#27272B", sunken: "#111113", hairline: "#333338", ink: "#F0F0F2", ink2: "#A8A8B0", ink3: "#8E8E96", inkFaint: "#66666E", dot: "#C2C2C8", dotEmpty: "#333338", onPrimary: "#18181B" },
  },
  {
    id: "black",
    name: "Black",
    note: "True black, OLED",
    vars: { paper: "#000000", raised: "#0D0D0D", sheet: "#161616", sunken: "#141414", hairline: "#262626", ink: "#F5F5F5", ink2: "#A3A3A3", ink3: "#8A8A8A", inkFaint: "#5C5C5C", dot: "#C4C4C4", dotEmpty: "#262626", onPrimary: "#000000" },
  },
];

export type Pair = { id: string; name: string; light: string; dark: string };

// No red, vermilion or orange: those mean "refused" here. Amber means "waiting".
export const ACCENTS: Pair[] = [
  { id: "cardano", name: "Cardano blue", light: "#0033AD", dark: "#6E8BFF" },
  { id: "electric", name: "Electric", light: "#2448FF", dark: "#7F97FF" },
  { id: "violet", name: "Violet", light: "#5B3FD9", dark: "#A790FF" },
  { id: "cyan", name: "Cyan", light: "#00719A", dark: "#56C7EE" },
  { id: "magenta", name: "Magenta", light: "#A3159E", dark: "#F27CE6" },
  { id: "lime", name: "Lime", light: "#3D6A00", dark: "#C4F04A" },
  { id: "steel", name: "Steel", light: "#3E5C76", dark: "#A9C7E8" },
];

export const PROJECTS: Pair[] = [
  {id:"ember",name:"Ember",light:"#ef491b",dark:"#e25123"},
  { id: "glacier", name: "Glacier teal", light: "#1F4E5F", dark: "#2F7088" },
  { id: "plum", name: "Plum", light: "#5A3D6B", dark: "#7C5A92" },
  { id: "olive", name: "Olive", light: "#5E5A2A", dark: "#8A8540" },
  { id: "cobalt", name: "Cobalt", light: "#0033AD", dark: "#2A4FCC" },
  { id: "slate", name: "Slate", light: "#3A3F4A", dark: "#4B5262" },
  { id: "none", name: "No tint", light: "#2A2A28", dark: "#3A3A37" },
];

export const BACKGROUNDS = [
  { id: "none", name: "None", note: "Plain surface" },
  { id: "dither", name: "Dither", note: "Ordered-dither sky, 4×4 pixels" },
  { id: "mesh", name: "Mesh", note: "Soft mesh gradient" },
  { id: "grain", name: "Grain", note: "Grainy gradient from the corners" },
  { id: "dots", name: "Dot grid", note: "Square dots, like the counts" },
  { id: "rays", name: "Light", note: "Light falling from the top" },
] as const;
export type BgId = (typeof BACKGROUNDS)[number]["id"];

export type Tuner = {
  light: string;
  dark: string;
  accent: string; // an ACCENTS id or a #hex
  project: string; // a PROJECTS id or a #hex
  bg: BgId;
  place: "top" | "page";
  strength: number; // 10..100
  motion: boolean;
};

// Abu's pick, 11 Dec 2026: Paper and Ink, Cardano blue, Glacier teal, grain at the top of the page at 45%, moving.
export const DEFAULT_TUNER: Tuner = {
  light: "paper",
  dark: "ink",
  accent: "cardano",
  project: "glacier",
  bg: "grain",
  place: "top",
  strength: 45,
  motion: true,
};

/* ---- colour helpers (for custom picks: keep text contrast at WCAG AA) ---- */
function hexToRgb(h: string): [number, number, number] {
  const s = h.replace("#", "");
  const v = s.length === 3 ? s.split("").map((c) => c + c).join("") : s.slice(0, 6);
  return [0, 2, 4].map((i) => parseInt(v.slice(i, i + 2), 16)) as [number, number, number];
}
function rgbToHex([r, g, b]: number[]) {
  return "#" + [r, g, b].map((x) => Math.round(Math.max(0, Math.min(255, x))).toString(16).padStart(2, "0")).join("");
}
function lum(h: string) {
  const [r, g, b] = hexToRgb(h).map((c) => {
    const x = c / 255;
    return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}
export function mix(a: string, b: string, t: number) {
  const A = hexToRgb(a);
  const B = hexToRgb(b);
  return rgbToHex(A.map((v, i) => v + (B[i] - v) * t));
}
/** Move a colour toward black (on light) or white (on dark) until it reads at 4.5:1. */
export function readable(hex: string, bg: string, target = 4.5) {
  const towards = lum(bg) > 0.4 ? "#000000" : "#FFFFFF";
  let c = hex;
  for (let i = 1; i <= 20 && contrast(c, bg) < target; i++) c = mix(hex, towards, i * 0.05);
  return c;
}

export function surfaceOf(list: Surface[], id: string) {
  return list.find((s) => s.id === id) ?? list[0];
}
export function accentFor(t: Tuner, mode: Mode) {
  const bg = (mode === "light" ? surfaceOf(LIGHT, t.light) : surfaceOf(DARK, t.dark)).vars.paper;
  if (t.accent.startsWith("#")) return readable(t.accent, bg);
  const a = ACCENTS.find((x) => x.id === t.accent) ?? ACCENTS[0];
  return readable(a[mode], bg);
}
export function projectFor(t: Tuner, mode: Mode) {
  if (t.project.startsWith("#")) return mode === "light" ? t.project : mix(t.project, "#FFFFFF", 0.12);
  const p = PROJECTS.find((x) => x.id === t.project) ?? PROJECTS[0];
  return p[mode];
}

/** The colours a background shader needs, as hex (shaders can't read CSS variables). */
export function shaderColours(t: Tuner, mode: Mode) {
  const s = (mode === "light" ? surfaceOf(LIGHT, t.light) : surfaceOf(DARK, t.dark)).vars;
  const accent = accentFor(t, mode);
  const project = projectFor(t, mode);
  return { paper: s.paper, raised: s.raised, ink: s.ink, dot: s.dot, dotEmpty: s.dotEmpty, hairline: s.hairline, accent, project, accentSoft: mix(accent, s.paper, 0.55) };
}

const MEANING = {
  light: "--kept-text:#0B6E52;--waiting-text:#8A5A00;--refused-text:#B42318;--kept:#24C19A;--waiting:#FBBF24;--refused:#F5785C;",
  dark: "--kept-text:#3DD9AE;--waiting-text:#F5B83D;--refused-text:#FF7A6B;--kept:#3DD9AE;--waiting:#F5B83D;--refused:#FF7A6B;",
};

function block(s: Surface, accent: string, mode: Mode) {
  const v = s.vars;
  return (
    `--paper:${v.paper};--raised:${v.raised};--sheet:${v.sheet};--sunken:${v.sunken};--hairline:${v.hairline};` +
    `--ink:${v.ink};--ink-2:${v.ink2};--ink-3:${v.ink3};--ink-faint:${v.inkFaint};--dot:${v.dot};--dot-empty:${v.dotEmpty};--on-primary:${v.onPrimary};` +
    `--accent:${accent};--accent-tint:color-mix(in oklab, var(--accent) ${mode === "light" ? 12 : 22}%, var(--paper));` +
    MEANING[mode] +
    (mode === "light"
      ? `--shadow-float:0 1px 0 rgba(17,17,17,0.04), 0 12px 32px -12px rgba(17,17,17,0.18);`
      : `--shadow-float:0 0 0 1px var(--hairline);`)
  );
}
function projectBlock(p: string, mode: Mode) {
  return (
    `--project:${p};` +
    `--project-tint:color-mix(in oklab, var(--project) ${mode === "light" ? 13 : 20}%, var(--paper));` +
    `--project-ink:color-mix(in oklab, var(--project) ${mode === "light" ? 85 : 40}%, var(--ink));`
  );
}

/** CSS for a pick. Selectors out-rank globals.css (:root, .dark, [data-project]) by one element. */
export function tunerCss(t: Tuner) {
  const L = surfaceOf(LIGHT, t.light);
  const D = surfaceOf(DARK, t.dark);
  const aL = accentFor(t, "light");
  const aD = accentFor(t, "dark");
  const pL = projectFor(t, "light");
  const pD = projectFor(t, "dark");
  return [
    `html:root{${block(L, aL, "light")}${projectBlock(pL, "light")}}`,
    `html:root [data-project]{${projectBlock(`var(--project-l, ${pL})`, "light")}}`,
    `html.dark{${block(D, aD, "dark")}${projectBlock(pD, "dark")}}`,
    `html.dark [data-project]{${projectBlock(`var(--project-d, ${pD})`, "dark")}}`,
    // Duo: the top bar, tabs and cover band take the dark surface on a light page
    `html.duo:not(.dark) .duo-dark{${block(D, aD, "dark")}${projectBlock(pD, "dark")}color:var(--ink);}`,
  ].join("\n");
}

export function describe(t: Tuner, mode: Mode) {
  const L = surfaceOf(LIGHT, t.light).name;
  const D = surfaceOf(DARK, t.dark).name;
  const a = t.accent.startsWith("#") ? `custom ${t.accent}` : ACCENTS.find((x) => x.id === t.accent)?.name;
  const p = t.project.startsWith("#") ? `custom ${t.project}` : PROJECTS.find((x) => x.id === t.project)?.name;
  const b = BACKGROUNDS.find((x) => x.id === t.bg)?.name;
  return `Yakusoku look · showing ${mode} · light: ${L} · dark: ${D} · accent: ${a} · project colour: ${p} · background: ${b}${t.bg === "none" ? "" : ` (${t.place === "top" ? "top of page" : "whole page"}, ${t.strength}%, ${t.motion ? "moving" : "still"})`}`;
}

/**
 * The product's look: Abu's pick (DEFAULT_TUNER) with Cardano blue as the colour of an account that
 * sets none (DESIGN.md, "The project's own colour"). Glacier teal was his pick for the demo account,
 * which stores it as its own colour.
 */
export const PRODUCT_LOOK: Tuner = { ...DEFAULT_TUNER, project: "cobalt" };

/** The colours a creator picks from, Cardano blue first (the default). */
export const ACCOUNT_COLOURS = [
  {id:"ember",name:"Ember"},
  { id: "cobalt", name: "Cardano blue" },
  { id: "glacier", name: "Glacier teal" },
  { id: "plum", name: "Plum" },
  { id: "olive", name: "Olive" },
  { id: "slate", name: "Slate" },
] as const;

/** An account's colour (a palette id or #hex) as the variables `[data-project]` reads, light and dark. */
export function projectVars(color: string | null | undefined): Record<string, string> | undefined {
  if (!color) return undefined;
  const p = PROJECTS.find((x) => x.id === color);
  if (p) return { "--project-l": p.light, "--project-d": p.dark };
  if (/^#[0-9a-f]{6}$/i.test(color)) return { "--project-l": color, "--project-d": mix(color, "#FFFFFF", 0.12) };
  return undefined;
}

/** An account's colour as one hex for a mode (for shaders, which can't read CSS variables). */
export function projectHex(color: string | null | undefined, mode: Mode): string | null {
  const v = projectVars(color);
  return v ? v[mode === "light" ? "--project-l" : "--project-d"]! : null;
}
