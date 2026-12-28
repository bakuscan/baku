import type { Metadata } from "next";
import Link from "next/link";

import { LegalPage } from "@/components/common/legal-page";
import { X_HANDLE } from "@/lib/x-handle";

export const metadata: Metadata = { title: "Terms" };

export default function TermsPage() {
  return (
    <LegalPage
      title="Terms"
      updated="24 December 2026"
      description="The rules for using Baku and our account on X. By using them, you agree to these terms."
      sections={[
        [
          "Not advice",
          <p key="a">
            Scores, verdicts and reports are automated indicators. They are not financial, legal or investment advice, not a
            security audit, and not a promise that a project is safe or unsafe. You decide what to do with your money.
          </p>,
        ],
        [
          "Results can be wrong",
          <p key="a">
            We rely on public data that can be missing, outdated or false. Projects also change after a scan. Each report shows
            how much could be checked. See the{" "}
            <Link href="/methodology" className="text-primary hover:underline">
              methodology
            </Link>{" "}
            for how scores are made.
          </p>,
        ],
        [
          "Fair use",
          <p key="a">
            Don&apos;t use Baku to harass people, to score private individuals, to break the law, or to overload our service or
            anyone else&apos;s. Don&apos;t get around the limits, and don&apos;t present an edited report as ours. We can limit
            or close access when these rules are broken.
          </p>,
        ],
        [
          "Paying for Pro",
          <p key="a">
            Pro is paid upfront for 30 days in the project&apos;s token, at the price shown, and never renews on its own. Part of
            each payment is burned as you pay. Blockchain payments can&apos;t be reversed and burned tokens can&apos;t be brought
            back, so check the amount before you confirm in your wallet.
          </p>,
        ],
        [
          "The X bot",
          <p key="a">
            @{X_HANDLE} answers public posts that mention it. Your post and the result appear in our Community panel. The bot may
            skip a request, for example when it is over a daily limit or there is nothing to check. See{" "}
            <Link href="/privacy" className="text-primary hover:underline">
              Privacy
            </Link>
            .
          </p>,
        ],
        [
          "Is your project in a report?",
          <p key="a">
            If something in a report about your project is wrong, tell{" "}
            <a className="text-primary hover:underline" href={`https://x.com/${X_HANDLE}`} target="_blank" rel="noreferrer">
              @{X_HANDLE}
            </a>{" "}
            on X and show us the evidence. A low score is not an accusation of a crime.
          </p>,
        ],
        [
          "Liability and changes",
          <p key="a">
            Baku is provided as it is, without guarantees. As far as the law allows, we are not responsible for losses that
            come from using it or relying on a report. We may change the service or these terms. The date above shows the latest
            version.
          </p>,
        ],
      ]}
    />
  );
}
