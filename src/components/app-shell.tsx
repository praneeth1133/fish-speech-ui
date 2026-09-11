"use client";

import { usePathname } from "next/navigation";
import { Sidebar } from "@/components/sidebar";
import { QueueProvider } from "@/components/queue-provider";
import { CharacterAssignment } from "@/components/character-assignment";

/**
 * The chrome around the app (sidebar + background providers). The login screen
 * is standalone, so on /login we render just the page with no sidebar/providers.
 */
export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();

  if (pathname === "/login") {
    return <>{children}</>;
  }

  return (
    <>
      <Sidebar />
      <main className="flex-1 flex min-h-0 min-w-0 overflow-hidden pt-[52px] lg:pt-0">
        {children}
      </main>
      <QueueProvider />
      <CharacterAssignment />
    </>
  );
}
