"use client";

import Link from "next/link";
import { CallWidget } from "@/features/call/CallWidget";
import { useLanguage } from "@/features/i18n/LanguageProvider";

/** The source code: this is an open personal project. */
const DEMO_URL = "https://github.com/ratulsaha2021/sheba-ai";

function LanguageToggle() {
  const { lang, setLang } = useLanguage();
  return (
    <div className="flex rounded-full border border-line bg-white p-0.5 text-sm" role="group" aria-label="Language">
      {(["en", "bn"] as const).map((code) => (
        <button
          key={code}
          type="button"
          onClick={() => setLang(code)}
          aria-pressed={lang === code}
          className={`rounded-full px-3 py-1 transition ${lang === code ? "bg-ink text-white" : "text-muted hover:text-ink"}`}
        >
          {code === "en" ? "EN" : "বাংলা"}
        </button>
      ))}
    </div>
  );
}

function SectionHeading({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <div className="mx-auto mb-10 max-w-2xl text-center">
      <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{title}</h2>
      {subtitle && <p className="mt-3 text-lg text-muted text-pretty">{subtitle}</p>}
    </div>
  );
}

export function Landing() {
  const { t } = useLanguage();

  return (
    <div id="top" className="flex flex-1 flex-col">
      <header className="sticky top-0 z-20 border-b border-line/70 bg-paper/85 backdrop-blur">
        <nav className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-4 px-4 sm:px-6" aria-label="Main">
          <Link href="#top" className="flex items-center gap-2 font-semibold tracking-tight">
            <span className="grid h-7 w-7 place-items-center rounded-full bg-ink text-xs text-white">S</span>
            Sheba AI
          </Link>
          <div className="hidden items-center gap-6 text-sm text-muted md:flex">
            <a href="#how" className="hover:text-ink">{t.nav.how}</a>
            <a href="#features" className="hover:text-ink">{t.nav.features}</a>
            <a href="#use-cases" className="hover:text-ink">{t.nav.useCases}</a>
            <a href="#data" className="hover:text-ink">{t.nav.data}</a>
          </div>
          <div className="flex items-center gap-2">
            <LanguageToggle />
            <Link href="/portal" className="btn-secondary hidden sm:inline-flex">{t.nav.portal}</Link>
          </div>
        </nav>
      </header>

      <main className="flex-1">
        {/* Hero: the value in one sentence, then straight to the live caller. */}
        <section className="relative overflow-hidden">
          {/* Phone: headline, then the caller, then the detail. Desktop: text left, caller right. */}
          <div className="mx-auto grid max-w-6xl items-center gap-x-12 gap-y-6 px-4 pb-16 pt-10 sm:px-6 lg:grid-cols-[1.05fr_1fr] lg:pb-24 lg:pt-16">
            <div className="text-center lg:col-start-1 lg:row-start-1 lg:self-end lg:text-left">
              <p className="mb-5 inline-flex items-center gap-2 rounded-full border border-line bg-white px-3 py-1 text-sm text-muted">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                {t.hero.eyebrow}
              </p>
              <h1 className="text-4xl font-semibold tracking-tight text-balance sm:text-5xl lg:text-6xl">{t.hero.title}</h1>
              <p className="mx-auto mt-5 max-w-xl text-lg text-muted text-pretty lg:mx-0">{t.hero.subtitle}</p>
            </div>

            <div className="lg:col-start-2 lg:row-span-2 lg:row-start-1">
              <CallWidget />
            </div>

            <div className="mx-auto max-w-xl text-center lg:col-start-1 lg:row-start-2 lg:mx-0 lg:self-start lg:text-left">
              <p className="mb-2 text-xs font-medium uppercase tracking-wider text-muted">{t.hero.tryTitle}</p>
              <ul className="flex flex-wrap justify-center gap-2 lg:justify-start">
                {t.hero.tries.map((line) => (
                  <li key={line} className="rounded-full border border-line bg-white px-3 py-1.5 font-bangla text-sm text-ink">
                    “{line}”
                  </li>
                ))}
              </ul>
              <p className="mt-4 text-sm text-muted">{t.hero.note}</p>
            </div>
          </div>
        </section>

        <section className="border-y border-line bg-white py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title={t.problem.title} subtitle={t.problem.subtitle} />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {t.problem.items.map((item) => (
                <div key={item.stat} className="rounded-3xl bg-surface p-6">
                  <h3 className="font-semibold">{item.stat}</h3>
                  <p className="mt-2 text-sm text-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="how" className="scroll-mt-20 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title={t.how.title} />
            <ol className="grid gap-4 md:grid-cols-3">
              {t.how.steps.map((step, i) => (
                <li key={step.title} className="card">
                  <span className="grid h-9 w-9 place-items-center rounded-full bg-ink text-sm font-medium text-white">{i + 1}</span>
                  <h3 className="mt-4 text-lg font-semibold">{step.title}</h3>
                  <p className="mt-2 text-muted">{step.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="features" className="scroll-mt-20 border-y border-line bg-white py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title={t.features.title} />
            <div className="grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-3">
              {t.features.items.map((item) => (
                <div key={item.title} className="border-t border-ink pt-4">
                  <h3 className="font-semibold">{item.title}</h3>
                  <p className="mt-2 text-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="use-cases" className="scroll-mt-20 py-16 sm:py-20">
          <div className="mx-auto max-w-6xl px-4 sm:px-6">
            <SectionHeading title={t.useCases.title} />
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              {t.useCases.items.map((item) => (
                <div key={item.title} className="card">
                  <h3 className="font-semibold">{item.title}</h3>
                  <p className="mt-2 text-sm text-muted">{item.body}</p>
                </div>
              ))}
            </div>
          </div>
        </section>

        <section id="data" className="scroll-mt-20 bg-ink py-16 text-white sm:py-20">
          <div className="mx-auto grid max-w-6xl items-center gap-10 px-4 sm:px-6 lg:grid-cols-2">
            <div>
              <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{t.data.title}</h2>
              <p className="mt-3 text-lg text-white/70">{t.data.subtitle}</p>
              <ul className="mt-6 space-y-3">
                {t.data.points.map((point) => (
                  <li key={point} className="flex gap-3 text-white/85">
                    <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full bg-cyan-300" />
                    {point}
                  </li>
                ))}
              </ul>
              <Link href="/portal" className="mt-8 inline-flex items-center gap-2 rounded-full bg-white px-6 py-3 font-medium text-ink transition hover:bg-white/90">
                {t.data.cta} →
              </Link>
            </div>
            <div className="overflow-x-auto rounded-3xl border border-white/15 bg-white/5 p-5 font-mono text-[13px] leading-relaxed text-white/80">
              <pre>{`calls ─┬─ transcript_turns   speaker · text_bn · text_en · started_ms
       ├─ call_extractions   name · phone · reason · preferred time
       │                     + validation flag per field
       ├─ call_events        every tool call the agent made
       ├─ appointments       doctor · slot · status
       └─ callbacks          reason · status

patients ── one row per phone number (+8801XXXXXXXXX)`}</pre>
            </div>
          </div>
        </section>

        <section id="demo" className="scroll-mt-20 py-16 sm:py-24">
          <div className="mx-auto max-w-3xl px-4 text-center sm:px-6">
            <h2 className="text-3xl font-semibold tracking-tight text-balance sm:text-4xl">{t.demo.title}</h2>
            <p className="mt-3 text-lg text-muted text-pretty">{t.demo.subtitle}</p>
            <div className="mt-8 flex flex-col items-center gap-3">
              <a href={DEMO_URL} className="btn-primary" target="_blank" rel="noopener noreferrer">{t.demo.button}</a>
              <a href="#top" className="text-sm text-muted underline underline-offset-4 hover:text-ink">{t.demo.or}</a>
            </div>
          </div>
        </section>
      </main>

      <footer className="border-t border-line py-8">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-3 px-4 text-sm text-muted sm:flex-row sm:px-6">
          <p>{t.footer.line}</p>
          <a href="#top" className="hover:text-ink">{t.footer.top} ↑</a>
        </div>
      </footer>
    </div>
  );
}
