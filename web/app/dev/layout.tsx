import { notFound } from "next/navigation";
import { PlainBar, PlainFooter } from "@/components/plain-bar";

export const metadata = { title: "Components", robots: { index: false } };

export default function DevLayout({ children }: { children: React.ReactNode }) {
  if (process.env.NODE_ENV !== "development") notFound();
  return (
    <div className="flex min-h-screen flex-col">
      <PlainBar />
      {children}
      <PlainFooter />
    </div>
  );
}
