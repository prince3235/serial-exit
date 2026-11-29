import { Check, X } from "lucide-react";
import { Button } from "./button";
import { GlassCard } from "./glass-card";
import { Reveal } from "./reveal";
import { SectionHeading } from "./section-heading";
import { SectionShell } from "./section-shell";

interface ComparisonRow {
  readonly other: string;
  readonly serialExit: string;
}

const COMPARISON_COPY = {
  index: "04",
  eyebrow: "The Smarter Choice",
  title: "Serial Exit vs. Other Firms",
  subheading: "Fewer intermediaries. Direct access.",
  supportingLine: "Why Serial Exit is the smarter choice for your next deal.",
  columns: {
    other: "Other Firms",
    serialExit: "Serial Exit",
  },
  rows: [
    {
      other: "High upfront fees",
      serialExit: "No upfront fees",
    },
    {
      other: "Long chain of intermediaries",
      serialExit: "Direct investor connections",
    },
    {
      other: "Heavy commissions (2%–6%)",
      serialExit: "Lower success fees (0.5%–2%)",
    },
  ] satisfies readonly ComparisonRow[],
  benefitsTitle: "Key Benefits of Serial Exit",
  benefits: [
    "No upfront payment.",
    "Fast connections with verified investors.",
    "Direct communication with fewer intermediaries.",
    "Lower success fees.",
  ],
  footnote:
    "Fee ranges are indicative. Commercial terms are agreed in writing before any introduction.",
  cta: {
    label: "Request access to live deal flow",
    href: "#contact",
  },
} as const;

/**
 * Comparison — "04 The Smarter Choice" section contrasting Serial Exit's
 * direct, lower-fee structure against multi-intermediary firms.
 */
export function Comparison() {
  const lastRowIndex = COMPARISON_COPY.rows.length - 1;

  return (
    <SectionShell id="compare" className="border-t border-white/[0.06] bg-[#0B0B0C]">
      <div className="max-w-3xl">
        <SectionHeading
          index={COMPARISON_COPY.index}
          eyebrow={COMPARISON_COPY.eyebrow}
          title={COMPARISON_COPY.title}
        />
        <Reveal delay={0.14} className="mt-5 space-y-2">
          <p className="font-sans text-lg font-medium tracking-tight text-foreground/90 sm:text-xl">
            {COMPARISON_COPY.subheading}
          </p>
          <p className="max-w-[62ch] text-[0.9375rem] leading-relaxed text-muted-foreground sm:text-base">
            {COMPARISON_COPY.supportingLine}
          </p>
        </Reveal>
      </div>

      <div className="mt-12 grid grid-cols-1 items-start gap-6 lg:mt-14 lg:grid-cols-12 lg:gap-8">
        {/* Comparison table + footnote */}
        <Reveal delay={0.18} className="lg:col-span-7">
          <div className="overflow-hidden rounded-[4px] border border-white/[0.08] bg-[#08080A]">
            <table className="w-full table-fixed border-collapse text-left">
              <caption className="sr-only">{COMPARISON_COPY.title}</caption>
              <thead>
                <tr className="border-b border-white/[0.08]">
                  <th
                    scope="col"
                    className="w-1/2 px-4 py-4 font-mono-display text-[0.6875rem] font-medium tracking-[0.22em] uppercase text-muted-foreground/75 sm:px-6 sm:py-5"
                  >
                    {COMPARISON_COPY.columns.other}
                  </th>
                  <th
                    scope="col"
                    className="w-1/2 border-l border-t-2 border-l-amber-500/30 border-t-amber-500/80 bg-amber-500/[0.07] px-4 py-4 sm:px-6 sm:py-5"
                  >
                    <span className="inline-flex items-center gap-2.5 font-mono-display text-[0.6875rem] font-semibold tracking-[0.22em] uppercase text-amber-400">
                      <span
                        aria-hidden="true"
                        className="inline-block h-2 w-2 rotate-45 bg-amber-400"
                      />
                      {COMPARISON_COPY.columns.serialExit}
                    </span>
                  </th>
                </tr>
              </thead>
              <tbody>
                {COMPARISON_COPY.rows.map((row, idx) => {
                  const isLast = idx === lastRowIndex;
                  return (
                    <tr
                      key={row.serialExit}
                      className={!isLast ? "border-b border-white/[0.06]" : undefined}
                    >
                      <td className="px-4 py-5 align-middle sm:px-6 sm:py-6">
                        <div className="flex items-start gap-3">
                          <span
                            aria-hidden="true"
                            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-xs border border-white/[0.08] bg-white/[0.02] text-red-400/60"
                          >
                            <X className="h-3.5 w-3.5" strokeWidth={1.75} />
                          </span>
                          <span className="text-[0.875rem] leading-snug text-muted-foreground/75 sm:text-[0.9375rem]">
                            {row.other}
                          </span>
                        </div>
                      </td>
                      <td className="border-l border-amber-500/25 bg-amber-500/[0.035] px-4 py-5 align-middle sm:px-6 sm:py-6">
                        <div className="flex items-start gap-3">
                          <span
                            aria-hidden="true"
                            className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-xs border border-amber-500/35 bg-amber-500/15 text-amber-400"
                          >
                            <Check className="h-3.5 w-3.5" strokeWidth={2} />
                          </span>
                          <span className="text-[0.875rem] font-medium leading-snug text-foreground sm:text-[0.9375rem]">
                            {row.serialExit}
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="mt-4 text-[0.75rem] leading-relaxed text-muted-foreground/75">
            {COMPARISON_COPY.footnote}
          </p>
        </Reveal>

        {/* Key Benefits card */}
        <Reveal delay={0.24} className="lg:col-span-5">
          <GlassCard className="p-6 sm:p-8" hover={false}>
            <h3 className="font-sans text-lg font-medium tracking-tight text-foreground sm:text-xl">
              {COMPARISON_COPY.benefitsTitle}
            </h3>

            <ul className="mt-6 space-y-4">
              {COMPARISON_COPY.benefits.map((benefit) => (
                <li key={benefit} className="flex items-start gap-3.5">
                  <span
                    aria-hidden="true"
                    className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-xs border border-amber-500/30 bg-amber-500/10 text-amber-400"
                  >
                    <Check className="h-3.5 w-3.5" strokeWidth={2} />
                  </span>
                  <span className="text-[0.9375rem] leading-relaxed text-foreground/85">
                    {benefit}
                  </span>
                </li>
              ))}
            </ul>
          </GlassCard>
        </Reveal>
      </div>

      <Reveal delay={0.28} className="mt-10">
        <Button href={COMPARISON_COPY.cta.href} variant="ghost" size="md" withArrow>
          {COMPARISON_COPY.cta.label}
        </Button>
      </Reveal>
    </SectionShell>
  );
}
