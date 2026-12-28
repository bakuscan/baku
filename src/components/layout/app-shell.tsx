"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Suspense, useState, type ReactNode } from "react";
import { Menu, ScanSearch } from "lucide-react";

import { Logo, LogoMark } from "@/components/brand/logo";
import { XLink } from "@/components/brand/x-link";
import { Button } from "@/components/ui/button";
import { ExpandingTabs } from "@/components/ui/expanding-tabs";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";
import { cn } from "@/lib/utils";

import { NAV_BAR, NAV_GROUPS, isActive, type NavItem } from "./nav";
import { ThemeToggle } from "./theme-toggle";

type ListProps = { onNavigate?: () => void; pathname: string | null };

/**
 * The pathname is runtime URL data, so the active state streams in behind
 * Suspense; the prerendered shell shows the same nav without a highlight.
 */
function WithPath({ list: List, onNavigate }: { list: (p: ListProps) => ReactNode; onNavigate?: () => void }) {
  return (
    <Suspense fallback={<List onNavigate={onNavigate} pathname={null} />}>
      <Active list={List} onNavigate={onNavigate} />
    </Suspense>
  );
}

function Active({ list: List, onNavigate }: { list: (p: ListProps) => ReactNode; onNavigate?: () => void }) {
  return <List onNavigate={onNavigate} pathname={usePathname()} />;
}

function Item({ item, pathname, onNavigate }: ListProps & { item: NavItem }) {
  const active = pathname !== null && isActive(pathname, item.href);
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-current={active ? "page" : undefined}
      className={cn(
        "flex h-11 items-center gap-3 rounded-full px-3 text-sm font-medium whitespace-nowrap text-sidebar-foreground/85 hover:bg-muted hover:text-foreground aria-[current]:bg-accent",
        active && "text-foreground",
      )}
    >
      <item.icon className={cn("size-4 shrink-0", active && "text-primary")} />
      {item.label}
    </Link>
  );
}

function Bar({ pathname }: ListProps) {
  const active = NAV_BAR.find((item) => pathname !== null && isActive(pathname, item.href));
  return (
    <div className="app-bar-links">
      <ExpandingTabs tabs={NAV_BAR} active={active?.href} label="Main" />
    </div>
  );
}

function Drawer(props: ListProps) {
  return (
    <nav aria-label="Main" className="relative isolate flex flex-1 flex-col gap-5 overflow-y-auto px-3 py-4">
      {NAV_GROUPS.map((group) => (
        <div key={group.label} className="flex flex-col gap-0.5">
          <div className="px-3 pb-1.5 text-xs text-muted-foreground">{group.label}</div>
          {group.items.map((item) => (
            <Item key={item.href} item={item} {...props} />
          ))}
        </div>
      ))}
    </nav>
  );
}

export function AppShell({ children, userSlot }: { children: ReactNode; userSlot: ReactNode }) {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex min-h-dvh flex-col gap-3.5 p-3.5 print:block print:p-0">
      <header className="sticky top-3.5 z-30 flex justify-center print:hidden">
        <div className="app-bar">
          <Sheet open={open} onOpenChange={setOpen}>
            <SheetTrigger asChild>
              <Button variant="ghost" size="icon" className="size-11 xl:hidden" aria-label="Open navigation">
                <Menu />
              </Button>
            </SheetTrigger>
            <SheetContent side="left" className="w-72 bg-sidebar p-0">
              <SheetTitle className="sr-only">Navigation</SheetTitle>
              <div className="flex h-16 items-center px-6">
                <Logo />
              </div>
              <WithPath list={Drawer} onNavigate={() => setOpen(false)} />
            </SheetContent>
          </Sheet>
          <Link href="/" className="rounded-full" aria-label="Baku home">
            <LogoMark className="size-10 p-1.5" />
          </Link>
          <WithPath list={Bar} />
          <div className="ml-auto flex items-center gap-2">
            <XLink />
            <ThemeToggle />
            <Button asChild className="h-10 px-4 max-sm:hidden">
              <Link href="/scan">
                <ScanSearch data-icon="inline-start" />
                New investigation
              </Link>
            </Button>
            {userSlot}
          </div>
        </div>
      </header>
      <main className="flex min-w-0 flex-1 flex-col *:w-full print:p-0">{children}</main>
    </div>
  );
}
