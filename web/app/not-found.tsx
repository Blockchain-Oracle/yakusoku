import { Lost } from "@/components/app/lost";

export const metadata = { title: "Not found" };

export default function NotFound() {
  return (
    <div className="flex min-h-screen flex-col">
      <Lost />
    </div>
  );
}
