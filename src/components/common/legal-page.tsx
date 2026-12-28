import type { ReactNode } from "react";

import { PageHeader } from "@/components/common/page-header";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

/** A page of plain text under headings, such as Privacy. */
export function LegalPage({ title, updated, description, sections }: { title: string; updated: string; description: string; sections: [string, ReactNode][] }) {
  return (
    <div className="mx-auto max-w-[1400px] space-y-3.5">
      <PageHeader eyebrow={`Updated ${updated}`} title={title} description={description} />
      <div className="grid gap-3.5 md:grid-cols-2">
        {sections.map(([heading, body]) => (
          <Card key={heading}>
            <CardHeader>
              <CardTitle>{heading}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm text-muted-foreground">{body}</CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}
