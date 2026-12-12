export default function LoadingAccountArea() {
  return (
    <main className="desk account-body stack" aria-busy="true" role="status">
      <span className="sr-only">Reading account records…</span>
      <div className="desk-pair motion-safe:animate-pulse" aria-hidden>
        {[0, 1].map((i) => (
          <div className="panel space-y-5" key={i}>
            <div className="h-5 w-32 rounded-full bg-sunken" />
            {[1, 2, 3].map((n) => (
              <div key={n} className="flex items-center gap-3">
                <div className="size-11 rounded-xl bg-sunken" />
                <div className="h-4 flex-1 rounded-full bg-sunken" />
              </div>
            ))}
          </div>
        ))}
      </div>
    </main>
  );
}
