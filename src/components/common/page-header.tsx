import type { ReactNode } from "react";

import { InkCanvas } from "@/components/brand/ink-canvas";

/** The top of every page: a title panel with a strip of the living ink beside it. */
export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
  eyebrow?: string;
}) {
  return (
    <div className="mb-3.5 grid gap-3.5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <div className="pane flex flex-col justify-end gap-5 rounded-[28px] p-6 sm:min-h-44 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0 self-end max-sm:self-start">
          {eyebrow && <div className="mb-2 font-pixel text-xs text-primary">{eyebrow}</div>}
          <h1 className="text-3xl leading-tight font-bold tracking-tight text-balance sm:text-4xl">{title}</h1>
          {description && <p className="mt-2 max-w-2xl text-[15px] text-muted-foreground text-pretty">{description}</p>}
        </div>
        {actions && <div className="flex shrink-0 items-center gap-2">{actions}</div>}
      </div>
      <div aria-hidden className="dark relative overflow-hidden rounded-[28px] bg-[#08070a] max-lg:hidden print:hidden">
        <InkCanvas />
      </div>
    </div>
  );
}
