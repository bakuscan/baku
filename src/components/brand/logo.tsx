import { cn } from "@/lib/utils";

/** Baku mark: the dream-eater of Japanese folklore, front-on, with scan rings for eyes and a curled trunk. */
export function LogoMark({ className }: { className?: string }) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img src="/brand/logo-mark.png" alt="" width={28} height={28} className={cn("size-7 shrink-0", className)} />
  );
}

export function Logo({
  collapsed = false,
  className,
}: {
  collapsed?: boolean;
  className?: string;
}) {
  return (
    <span className={cn("flex items-center gap-2.5", className)}>
      <LogoMark />
      {!collapsed && (
        <span className="text-[20px] leading-none font-bold tracking-[-0.02em]">
          Baku
        </span>
      )}
    </span>
  );
}
