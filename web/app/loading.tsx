export default function Loading() {
  return <main role="status" className="mx-auto w-[90%] max-w-[1090px] flex-1 py-16">
    <span className="sr-only">Loading Yakusoku…</span>
    <div aria-hidden className="motion-safe:animate-pulse">
      <div className="mb-8 h-11 w-48 rounded-lg bg-hairline" />
      <div className="grid gap-6 md:grid-cols-[2fr_3fr]">
        <div className="aspect-[1.6] rounded-xl bg-hairline" />
        <div className="space-y-6 rounded-xl border bg-sheet p-6">{[66,45,72,58,62].map(n=><div key={n} style={{width:n+"%"}} className="h-5 rounded-full bg-sunken"/>)}</div>
      </div>
    </div>
  </main>
}
