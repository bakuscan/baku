import type { Metadata } from "next";

import { LegalPage } from "@/components/common/legal-page";
import { PLANS } from "@/lib/config/plans";
import { X_HANDLE } from "@/lib/x-handle";

export const metadata: Metadata = { title: "Privacy" };

const days = (id: string) => PLANS.find((p) => p.id === id)?.limits.reportRetentionDays;

export default function PrivacyPage() {
  return (
    <LegalPage
      title="Privacy"
      updated="24 December 2026"
      description="What Baku stores, why, and how to have it removed."
      sections={[
        [
          "Your account",
          <p key="a">
            Your wallet address is your account. We store it, any name you add, and for each sign-in the IP address and
            browser type. We don&apos;t ask for your email. The message you sign proves the wallet is yours. It is not a
            transaction.
          </p>,
        ],
        [
          "Your scans",
          <p key="a">
            We store what you scan, the evidence and screenshots collected, and the report. Reports are private until you
            share a link. They are deleted after {days("free")} days on the Free plan and {days("pro")} days on Pro. You can
            delete one sooner from its report page. We also store your watchlist and alerts.
          </p>,
        ],
        [
          "When you tag our X bot",
          <>
            <p>
              If you mention @{X_HANDLE} on X, we store your public post, your name and handle, and the project you asked
              about. The post, the result and a link to our reply appear in the Community panel, which anyone can see.
            </p>
            <p>
              If you delete the post or make it private, we remove its text, your name and your handle within 24 hours. We also
              remove them, usually within two days, once newer posts push yours off the panel. We don&apos;t sell X data or use it to train AI models.
            </p>
          </>,
        ],
        [
          "Who else receives data",
          <p key="a">
            To check a project, we send its link, address or name to public data sources, such as GitHub, X, block explorers,
            blockchain nodes, and token market and security services. An AI provider may receive text from the project&apos;s
            website and the report&apos;s findings to write a summary. We don&apos;t send them your wallet address or IP
            address. The website you scan is visited from our server, not from your browser.
          </p>,
        ],
        [
          "Cookies",
          <p key="a">
            We use cookies only to sign you in and keep you signed in. Your light or dark theme is saved in your browser. There
            are no ads and no tracking or analytics scripts.
          </p>,
        ],
        [
          "Removing your data",
          <p key="a">
            To have your account and its data deleted, or a post taken off the Community panel, write to{" "}
            <a className="text-primary hover:underline" href={`https://x.com/${X_HANDLE}`} target="_blank" rel="noreferrer">
              @{X_HANDLE}
            </a>{" "}
            on X. We may ask you to sign a message to prove the wallet is yours.
          </p>,
        ],
      ]}
    />
  );
}
