import { lazy, Suspense, useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import AppPhonePreview from "../../components/AppPhonePreview";
import { Wordmark } from "../../components/BrandLogo";
import ManualShowcase from "../../components/ManualShowcase";
import ProductTour from "../../components/ProductTour";
import {
  isStripeDonateConfigured,
  StripeDonateButton,
} from "../../components/StripeDonateButton";
import Mate from "../../img/Mate.png";
import "./About.css";

/** The figure carries its own drawing kit, so it loads in its own chunk. */
const EdgeControllerFigure = lazy(
  () => import("../../components/EdgeControllerFigure"),
);

const EDGE_FACTS = [
  "about.edgeFactPi",
  "about.edgeFactRevPi",
  "about.edgeFactSync",
] as const;

function useRevealOnScroll() {
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    const nodes = root.querySelectorAll<HTMLElement>("[data-reveal]");
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            entry.target.classList.add("is-revealed");
            observer.unobserve(entry.target);
          }
        }
      },
      { threshold: 0.12, rootMargin: "0px 0px -6% 0px" },
    );

    nodes.forEach((node) => observer.observe(node));
    return () => observer.disconnect();
  }, []);

  return rootRef;
}

function About() {
  const { t } = useTranslation();
  const rootRef = useRevealOnScroll();

  return (
    <div className="landing" ref={rootRef} data-theme="light">
      <section className="landing-hero" aria-labelledby="landing-brand">
        <div className="landing-hero__veil" aria-hidden="true" />
        <div className="landing-hero__content">
          <p className="landing-hero__eyebrow">{t("about.eyebrow")}</p>
          <h1 id="landing-brand" className="landing-hero__brand">
            <Wordmark
              height={64}
              className="landing-hero__wordmark"
              title={t("common.brand")}
            />
          </h1>
          <p className="landing-hero__headline">{t("about.headline")}</p>
          <p className="landing-hero__body">{t("about.heroBody")}</p>
        </div>
      </section>

      <section
        id="product"
        className="landing-section landing-section--tour"
        aria-labelledby="product-title"
      >
        <ProductTour />
      </section>

      <section
        id="edge"
        className="landing-section landing-section--muted"
        data-reveal
        aria-labelledby="edge-title"
      >
        <div className="landing-section__inner landing-section__inner--edge">
          <div className="landing-app-copy">
            <p className="landing-kicker">{t("about.edgeKicker")}</p>
            <h2 id="edge-title" className="landing-title">
              {t("about.edgeTitle")}
            </h2>
            <p className="landing-lede">{t("about.edgeBody")}</p>
            <ul className="landing-facts">
              {EDGE_FACTS.map((key) => (
                <li key={key} className="landing-facts__item">
                  {t(key)}
                </li>
              ))}
            </ul>
          </div>
          <div className="landing-edge-figure">
            <Suspense
              fallback={
                <div className="landing-edge-figure__slot" aria-hidden="true" />
              }
            >
              <EdgeControllerFigure />
            </Suspense>
          </div>
        </div>
      </section>

      <section
        id="manuals"
        className="landing-section"
        data-reveal
        aria-labelledby="manuals-title"
      >
        <ManualShowcase />
      </section>

      <section
        id="app"
        className="landing-section landing-section--muted"
        data-reveal
        aria-labelledby="app-title"
      >
        <div className="landing-section__inner landing-section__inner--app">
          <div className="landing-app-copy">
            <p className="landing-kicker">{t("about.productKicker")}</p>
            <h2 id="app-title" className="landing-title">
              {t("about.productTitle")}
            </h2>
            <p className="landing-lede">{t("about.productBody")}</p>
          </div>
          <AppPhonePreview />
        </div>
      </section>

      <section
        id="about"
        className="landing-section"
        data-reveal
        aria-labelledby="story-title"
      >
        <div className="landing-section__inner landing-section__inner--story">
          <p className="landing-kicker">{t("about.storyKicker")}</p>
          <h2 id="story-title" className="landing-title">
            {t("about.storyTitle")}
          </h2>
          <p className="landing-lede landing-lede--story">
            {t("about.storyLede")}
          </p>

          <ol
            className="landing-evidence"
            aria-label={t("about.evidenceLabel")}
          >
            <li className="landing-evidence__item">
              <h3 className="landing-evidence__title">
                {t("about.evidenceTeachTitle")}
              </h3>
              <p className="landing-evidence__text">
                {t("about.evidenceTeachBody")}
              </p>
            </li>
            <li className="landing-evidence__item">
              <h3 className="landing-evidence__title">
                {t("about.evidenceSafetyTitle")}
              </h3>
              <p className="landing-evidence__text">
                {t("about.evidenceSafetyBody")}
              </p>
            </li>
            <li className="landing-evidence__item">
              <h3 className="landing-evidence__title">
                {t("about.evidenceProcessTitle")}
              </h3>
              <p className="landing-evidence__text">
                {t("about.evidenceProcessBody")}
              </p>
            </li>
          </ol>

          <div className="landing-refs">
            <h3 className="landing-refs__title">{t("about.refsTitle")}</h3>
            <ol className="landing-refs__list">
              <li>
                <cite>{t("about.ref1")}</cite>
              </li>
              <li>
                <cite>{t("about.ref2")}</cite>
              </li>
              <li>
                <cite>{t("about.ref3")}</cite>
              </li>
              <li>
                <cite>{t("about.ref4")}</cite>
              </li>
              <li>
                <cite>{t("about.ref5")}</cite>
              </li>
              <li>
                <cite>{t("about.ref6")}</cite>
              </li>
            </ol>
          </div>
        </div>
      </section>

      <section
        id="team"
        className="landing-section landing-section--muted"
        data-reveal
        aria-labelledby="team-title"
      >
        <div className="landing-section__inner landing-section__inner--team">
          <p className="landing-kicker">{t("about.teamKicker")}</p>
          <h2 id="team-title" className="landing-title">
            {t("about.teamTitle")}
          </h2>
          <article className="landing-team-member">
            <img
              className="landing-team-member__photo"
              src={Mate}
              alt={t("about.founderName")}
              width={96}
              height={96}
            />
            <div className="landing-team-member__copy">
              <p className="landing-team-member__role">{t("about.founder")}</p>
              <h3 className="landing-team-member__name">
                {t("about.founderName")}
              </h3>
              <p className="landing-team-member__text">
                {t("about.founderBody")}
              </p>
            </div>
          </article>
        </div>
      </section>

      {isStripeDonateConfigured() ? (
        <section
          id="support"
          className="landing-cta"
          data-reveal
          aria-labelledby="support-title"
        >
          <div className="landing-cta__inner">
            <h2
              id="support-title"
              className="landing-title landing-title--on-accent"
            >
              {t("about.supportTitle")}
            </h2>
            <p className="landing-lede landing-lede--on-accent">
              {t("about.supportBody")}
            </p>
            <StripeDonateButton />
          </div>
        </section>
      ) : null}
    </div>
  );
}

export default About;
