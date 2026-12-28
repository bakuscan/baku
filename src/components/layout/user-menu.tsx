import Link from "next/link";
import { Bell, CreditCard, LogOut, Settings, ShieldCheck, Wallet } from "lucide-react";

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { logoutAction } from "@/lib/auth/actions";
import { getCurrentUser } from "@/lib/auth/server";
import { shortAddress } from "@/lib/auth/wallet";
import { unreadAlertCount } from "@/lib/monitoring/service";

export async function UserMenu() {
  const user = await getCurrentUser();
  if (!user) {
    return (
      <Button asChild variant="outline" className="h-10 px-4">
        <Link href="/login">
          <Wallet data-icon="inline-start" /> Connect wallet
        </Link>
      </Button>
    );
  }
  const unread = await unreadAlertCount(user).catch(() => 0);
  const initials = (user.displayName ?? user.wallet.replace(/^0x/, "")).slice(0, 2).toUpperCase();
  return (
    <div className="flex items-center gap-1">
      <Button asChild variant="ghost" size="icon" className="relative size-10" aria-label={unread ? `${unread} unread alerts` : "Alerts"}>
        <Link href="/alerts">
          <Bell />
          {unread > 0 && (
            <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-critical px-1 text-[10px] leading-4 font-semibold text-white tabular">
              {unread > 99 ? "99+" : unread}
            </span>
          )}
        </Link>
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="ghost" size="icon" className="size-10" aria-label="Account menu">
            <Avatar className="size-7">
              <AvatarFallback className="bg-primary/15 text-[11px] text-primary">{initials}</AvatarFallback>
            </Avatar>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="font-normal">
            <div className="truncate text-sm font-medium">{user.displayName ?? shortAddress(user.wallet)}</div>
            <div className="truncate text-xs text-muted-foreground">
              {shortAddress(user.wallet)} · {user.plan}
            </div>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem asChild>
            <Link href="/settings">
              <Settings /> Settings
            </Link>
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link href="/pricing">
              <CreditCard /> Plan & usage
            </Link>
          </DropdownMenuItem>
          {user.role === "admin" && (
            <DropdownMenuItem asChild>
              <Link href="/admin">
                <ShieldCheck /> Admin
              </Link>
            </DropdownMenuItem>
          )}
          <DropdownMenuSeparator />
          <form action={logoutAction}>
            <DropdownMenuItem asChild>
              <button type="submit" className="w-full">
                <LogOut /> Disconnect
              </button>
            </DropdownMenuItem>
          </form>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
