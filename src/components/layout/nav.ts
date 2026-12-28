import {
  Bell,
  Bot,
  BookOpen,
  Clock,
  CreditCard,
  Eye,
  GitCompare,
  LayoutDashboard,
  ScanSearch,
  Settings,
  type LucideIcon,
} from "lucide-react";

export interface NavItem {
  href: string;
  label: string;
  icon: LucideIcon;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

export const NAV_GROUPS: NavGroup[] = [
  {
    label: "Investigate",
    items: [
      { href: "/dashboard", label: "Dashboard", icon: LayoutDashboard },
      { href: "/scan", label: "New investigation", icon: ScanSearch },
      { href: "/history", label: "History", icon: Clock },
      { href: "/compare", label: "Compare", icon: GitCompare },
    ],
  },
  {
    label: "Monitor",
    items: [
      { href: "/watchlist", label: "Watchlist", icon: Eye },
      { href: "/alerts", label: "Alerts", icon: Bell },
    ],
  },
  {
    label: "Account",
    items: [
      { href: "/mcp", label: "MCP", icon: Bot },
      { href: "/methodology", label: "Methodology", icon: BookOpen },
      { href: "/settings", label: "Settings", icon: Settings },
      { href: "/pricing", label: "Pricing", icon: CreditCard },
    ],
  },
];

/** The bar on wide screens. Scan is the button beside it, settings sit in the account menu. */
export const NAV_BAR: NavItem[] = NAV_GROUPS.flatMap((g) => g.items).filter((i) => i.href !== "/scan" && i.href !== "/settings");

export function isActive(pathname: string, href: string): boolean {
  if (href === "/") return pathname === "/";
  return pathname === href || pathname.startsWith(`${href}/`);
}
