import { getAllEntries, seedIfEmpty } from "@/lib/audit";
import DashboardTable from "./DashboardTable";

export const dynamic = "force-dynamic";

export default function DashboardPage() {
  seedIfEmpty();
  const entries = getAllEntries();

  return (
    <div className="flex flex-1 flex-col bg-background px-6 py-10 sm:px-10">
      <div className="mx-auto w-full max-w-5xl">
        <DashboardTable initialEntries={entries} />
      </div>
    </div>
  );
}
