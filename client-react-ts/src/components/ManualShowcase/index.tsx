import { useState } from "react";
import { useTranslation } from "react-i18next";
import cardsPage from "./pages/guide-cards.webp";
import coverPage from "./pages/guide-cover.webp";
import labelsPage from "./pages/guide-labels.webp";
import railPage from "./pages/guide-rail.webp";
import "./ManualShowcase.css";

/**
 * Sample wiring guide offered for download. Drop the PDF into `./sample/`
 * (for example `sample/bioversee-sample-wiring-guide.pdf`) and the button
 * turns on by itself. A file named `*.de.pdf` or `*.hu.pdf` is preferred for
 * that language.
 */
const SAMPLE_PDFS = import.meta.glob<string>("./sample/*.pdf", {
  eager: true,
  query: "?url",
  import: "default",
});

function samplePdfFor(language: string): { url: string; fileName: string } | null {
  const entries = Object.entries(SAMPLE_PDFS);
  if (!entries.length) return null;
  const lang = language.slice(0, 2).toLowerCase();
  const isLocalized = (path: string) => /\.[a-z]{2}\.pdf$/i.test(path);
  const pick =
    entries.find(([path]) => path.toLowerCase().endsWith(`.${lang}.pdf`)) ??
    entries.find(([path]) => !isLocalized(path)) ??
    entries[0];
  const fileName = pick[0].split("/").pop() ?? "bioversee-sample-wiring-guide.pdf";
  return { url: pick[1], fileName };
}

/** Pages rendered from a guide the real generator built for a pilot plant. */
const PAGES = [
  { id: "cover", src: coverPage, labelKey: "about.manualPageCover" },
  { id: "rail", src: railPage, labelKey: "about.manualPageRail" },
  { id: "cards", src: cardsPage, labelKey: "about.manualPageCards" },
  { id: "labels", src: labelsPage, labelKey: "about.manualPageLabels" },
] as const;

const FACTS = ["about.manualFactCards", "about.manualFactParts", "about.manualFactLabels"] as const;

function ManualShowcase() {
  const { t, i18n } = useTranslation();
  const [active, setActive] = useState(0);
  const sample = samplePdfFor(i18n.resolvedLanguage ?? i18n.language ?? "en");

  return (
    <div className="manual">
      <figure className="manual__pages" aria-label={t("about.manualPagesLabel")}>
        <div className="manual__stack">
          {PAGES.map((page, i) => {
            const slot = (i - active + PAGES.length) % PAGES.length;
            const name = t(page.labelKey);
            return (
              <button
                key={page.id}
                type="button"
                className={`manual__page${slot === 0 ? " is-front" : ""}`}
                data-slot={slot}
                style={{ zIndex: PAGES.length - slot }}
                aria-label={t("about.manualShowPage", { name })}
                aria-pressed={slot === 0}
                onClick={() => setActive(i)}
              >
                <img
                  src={page.src}
                  alt={t("about.manualPageAlt", { name })}
                  width={680}
                  height={962}
                  loading="lazy"
                  decoding="async"
                />
              </button>
            );
          })}
        </div>
        <figcaption className="manual__picker">
          <span className="manual__chips">
            {PAGES.map((page, i) => (
              <button
                key={page.id}
                type="button"
                className={`manual__chip${i === active ? " is-active" : ""}`}
                aria-pressed={i === active}
                onClick={() => setActive(i)}
              >
                {t(page.labelKey)}
              </button>
            ))}
          </span>
          <span className="manual__note">{t("about.manualPagesNote")}</span>
        </figcaption>
      </figure>

      <div className="landing-app-copy manual__copy">
        <p className="landing-kicker">{t("about.manualKicker")}</p>
        <h2 id="manuals-title" className="landing-title">
          {t("about.manualTitle")}
        </h2>
        <p className="landing-lede">{t("about.manualBody")}</p>
        <ul className="landing-facts">
          {FACTS.map((key) => (
            <li key={key} className="landing-facts__item">
              {t(key)}
            </li>
          ))}
        </ul>
        {sample ? (
          <a className="landing-btn landing-btn--primary manual__download" href={sample.url} download={sample.fileName}>
            <span className="manual__download-icon" aria-hidden="true" />
            {t("about.manualDownload")}
          </a>
        ) : (
          <span className="landing-btn landing-btn--primary landing-btn--disabled manual__download" aria-disabled="true">
            <span className="manual__download-icon" aria-hidden="true" />
            {t("about.manualDownloadSoon")}
          </span>
        )}
      </div>
    </div>
  );
}

export default ManualShowcase;
