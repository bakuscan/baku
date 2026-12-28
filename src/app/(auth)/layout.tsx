import Link from "next/link";

import { InkCanvas } from "@/components/brand/ink-canvas";
import { Logo } from "@/components/brand/logo";

export default function AuthLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="grid min-h-dvh gap-3.5 p-3.5 max-lg:grid-rows-[1fr_180px] lg:grid-cols-[minmax(0,480px)_minmax(0,1fr)]">
      <div className="pane flex flex-col justify-between gap-10 rounded-[28px] p-6 sm:p-10 [&_[data-slot=card]]:bg-transparent [&_[data-slot=card]]:ring-0 [&_[data-slot=card]]:[--card-spacing:0px]">
        <Link href="/" className="self-start" aria-label="Baku home">
          <Logo />
        </Link>
        {children}
        <p className="text-xs text-muted-foreground">Scores are analytical indicators, not investment advice.</p>
      </div>
      <div aria-hidden className="relative overflow-hidden rounded-[28px] bg-[#08070a]">
        <InkCanvas />
      </div>
    </div>
  );
}
