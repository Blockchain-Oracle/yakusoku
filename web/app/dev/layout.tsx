export const metadata = { title: "Components", robots: { index: false } };

export default function DevLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex min-h-screen flex-col">{children}</div>;
}
