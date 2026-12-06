"use client";

import { ReactNode, useEffect } from "react";
import { usePathname, useRouter } from "next/navigation";
import { signOut, useSession } from "next-auth/react";
import { Toaster } from "sonner";
import { SidebarProvider, SidebarInset } from "@/components/ui/sidebar";
import { AppSidebar } from "@/components/app-sidebar";
import { Topbar } from "@/components/topbar";
import { LoadingState } from "@/components/ui";
import { canOpenPage } from "@/utils/pageAccess";

interface LayoutProps {
  children: ReactNode;
}

export default function ProtectedLayout({ children }: LayoutProps) {
  const pathname = usePathname();
  const router = useRouter();
  const { data: session, status } = useSession();

  useEffect(() => {
    if (status === "unauthenticated") {
      router.push("/login");
    }
  }, [status, router]);

  // The session cookie can outlive a deactivation, so check the database on
  // load and on each page change. An inactive account is signed out.
  useEffect(() => {
    if (status !== "authenticated") return;
    fetch("/api/me", { cache: "no-store" })
      .then((res) => {
        if (res.status === 401) {
          signOut({ callbackUrl: "/login" });
        }
      })
      .catch(() => {
        /* network blip: the next navigation will check again */
      });
  }, [status, pathname]);

  const role = session?.user?.role ?? "EMPLOYEE";
  const allowed = canOpenPage(pathname, role);

  // A page this role can't use (typed address or old bookmark) goes to the dashboard.
  useEffect(() => {
    if (status === "authenticated" && !allowed) router.replace("/dashboard");
  }, [status, allowed, router]);

  if (status === "loading") {
    return <LoadingState message="Loading..." />;
  }

  if (status === "unauthenticated") {
    return null; // redirect is already firing above
  }

  if (!allowed) return <LoadingState message="Loading..." />;

  return (
    <SidebarProvider>
      <AppSidebar userRole={role} />
      <SidebarInset className="min-w-0">
        <Topbar />
        <main className="p-4 md:p-8 bg-background min-h-screen">
          {children}
        </main>
      </SidebarInset>
      <Toaster richColors position="top-right" />
    </SidebarProvider>
  );
}
