import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Wordmark } from "../BrandLogo";
import "./AppPhonePreview.css";

type PhoneTab = "devices" | "inbox" | "account";
type DevicesMode = "units" | "blueprint";

const TABS: PhoneTab[] = ["devices", "inbox", "account"];

/** iPhone mock of the Bioversee app: Devices (units or plant map), Inbox, Account. */
function AppPhonePreview() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<PhoneTab>("devices");
  const [mode, setMode] = useState<DevicesMode>("blueprint");
  const tabIndex = TABS.indexOf(tab);

  return (
    <div className="phone-preview">
      <div className="phone-preview__frame" aria-label={t("about.phoneLabel")}>
        <div className="phone-preview__bezel">
          <div className="phone-preview__island" aria-hidden="true" />
          <div className="phone-preview__screen">
            <div className="phone-preview__status" aria-hidden="true">
              <span className="phone-preview__time">9:41</span>
              <span className="phone-preview__status-icons">
                <span className="phone-preview__sig" />
                <span className="phone-preview__wifi" />
                <span className="phone-preview__bat" />
              </span>
            </div>

            <div className="phone-preview__body">
              <div
                className="phone-preview__track"
                style={{ transform: `translate3d(-${tabIndex * 100}%, 0, 0)` }}
              >
                <div
                  className="phone-preview__page"
                  aria-hidden={tab !== "devices"}
                >
                  <DevicesScreen
                    mode={mode}
                    onMode={setMode}
                    interactive={tab === "devices"}
                  />
                </div>
                <div
                  className="phone-preview__page"
                  aria-hidden={tab !== "inbox"}
                >
                  <InboxSkeleton />
                </div>
                <div
                  className="phone-preview__page"
                  aria-hidden={tab !== "account"}
                >
                  <AccountSkeleton />
                </div>
              </div>
            </div>

            <nav
              className="phone-preview__tabbar"
              aria-label={t("about.phoneTabsLabel")}
            >
              <div
                className="phone-preview__tab-thumb"
                data-index={tabIndex}
                aria-hidden="true"
              />
              <TabButton
                active={tab === "devices"}
                label={t("about.phoneDevices")}
                onClick={() => setTab("devices")}
                icon="devices"
              />
              <TabButton
                active={tab === "inbox"}
                label={t("about.phoneInbox")}
                onClick={() => setTab("inbox")}
                icon="inbox"
                badge
              />
              <TabButton
                active={tab === "account"}
                label={t("about.phoneAccount")}
                onClick={() => setTab("account")}
                icon="account"
              />
            </nav>
          </div>
        </div>
      </div>
      <p className="phone-preview__caption">{t("about.phoneCaption")}</p>
    </div>
  );
}

function TabButton({
  active,
  label,
  onClick,
  icon,
  badge = false,
}: {
  active: boolean;
  label: string;
  onClick: () => void;
  icon: "devices" | "inbox" | "account";
  badge?: boolean;
}) {
  return (
    <button
      type="button"
      className={`phone-preview__tab${active ? " is-active" : ""}`}
      aria-current={active ? "page" : undefined}
      onClick={onClick}
    >
      <span
        className="phone-preview__tab-icon"
        data-icon={icon}
        aria-hidden="true"
      >
        {badge ? <span className="phone-preview__tab-badge">2</span> : null}
      </span>
      <span className="phone-preview__tab-label">{label}</span>
    </button>
  );
}

function DevicesScreen({
  mode,
  onMode,
  interactive,
}: {
  mode: DevicesMode;
  onMode: (mode: DevicesMode) => void;
  interactive: boolean;
}) {
  const { t } = useTranslation();
  return (
    <div className="phone-sk phone-sk--devices">
      <div className="phone-dev__head">
        <span className="phone-sk__dot" aria-hidden="true" />
        <Wordmark
          height={12}
          className="phone-dev__brand"
          title={t("common.brand")}
        />
        <span
          className="phone-dev__modes"
          role="group"
          aria-label={t("about.phoneModesLabel")}
        >
          <span
            className="phone-dev__mode-thumb"
            data-mode={mode}
            aria-hidden="true"
          />
          {(["units", "blueprint"] as const).map((value) => (
            <button
              key={value}
              type="button"
              className={`phone-dev__mode${mode === value ? " is-active" : ""}`}
              aria-pressed={mode === value}
              tabIndex={interactive ? 0 : -1}
              onClick={() => onMode(value)}
            >
              {value === "units"
                ? t("about.phoneUnits")
                : t("about.phoneBlueprint")}
            </button>
          ))}
        </span>
        <span className="phone-dev__scan" aria-hidden="true" />
      </div>
      <span className="phone-dev__plant" aria-hidden="true">
        <span className="phone-sk__bar" />
      </span>
      <div className="phone-dev__views" data-mode={mode} aria-hidden="true">
        <div className="phone-dev__view phone-dev__view--units">
          <UnitsList />
        </div>
        <div className="phone-dev__view phone-dev__view--map">
          <MiniMap />
        </div>
      </div>
    </div>
  );
}

const UNITS = [
  { tag: "BR-101", live: true },
  { tag: "BR-102", live: true },
  { tag: "DP-101", live: true },
  { tag: "P-101", live: false },
  { tag: "TCU-101", live: true },
];

function UnitsList() {
  return (
    <div className="phone-sk__list">
      {UNITS.map((unit) => (
        <div key={unit.tag} className="phone-sk__device">
          <span className="phone-sk__lines">
            <span className="phone-dev__tag">{unit.tag}</span>
            <span className="phone-sk__bar phone-sk__bar--title" />
            <span className="phone-sk__bar phone-sk__bar--sub" />
          </span>
          {unit.live ? <span className="phone-dev__live">LIVE</span> : null}
          <span className="phone-sk__chevron" />
        </div>
      ))}
    </div>
  );
}

type Pt = [number, number];
const line = (points: Pt[]) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x} ${y}`).join(" ");

function Flow({
  points,
  kind,
}: {
  points: Pt[];
  kind: "water" | "air" | "jacket" | "dose" | "shut";
}) {
  const d = line(points);
  return (
    <g className={`phone-map__pipe phone-map__pipe--${kind}`}>
      <path className="phone-map__pipe-base" d={d} />
      <path className="phone-map__pipe-flow" d={d} />
    </g>
  );
}

function Valve({
  x,
  y,
  open = true,
  label,
}: {
  x: number;
  y: number;
  open?: boolean;
  label?: string;
}) {
  return (
    <g className={`phone-map__valve${open ? "" : " is-shut"}`}>
      <circle cx={x} cy={y} r={5.4} />
      <path
        d={`M${x - 3.2} ${y - 2.3} L${x + 3.2} ${y + 2.3} L${x + 3.2} ${y - 2.3} L${x - 3.2} ${y + 2.3} Z`}
      />
      {label ? (
        <g
          transform={`translate(${x + 7} ${y + 3})`}
          className="phone-map__chip"
        >
          <rect width={label.length * 4.4 + 6} height={9} rx={4.5} />
          <text x={3} y={6.6}>
            {label}
          </text>
        </g>
      ) : null}
    </g>
  );
}

function Tank({
  x,
  y,
  tag,
  level,
  temp,
  alarm = false,
}: {
  x: number;
  y: number;
  tag: string;
  level: number;
  temp: string;
  alarm?: boolean;
}) {
  const w = 62;
  const h = 50;
  return (
    <g className={`phone-map__tank${alarm ? " is-alarm" : ""}`}>
      <clipPath id={`phone-tank-${tag}`}>
        <rect x={x} y={y} width={w} height={h} rx={10} />
      </clipPath>
      <rect
        className="phone-map__tank-body"
        x={x}
        y={y}
        width={w}
        height={h}
        rx={10}
      />
      <rect
        className="phone-map__tank-water"
        x={x}
        y={y + h * (1 - level)}
        width={w}
        height={h * level}
        clipPath={`url(#phone-tank-${tag})`}
      />
      <rect
        className="phone-map__tank-edge"
        x={x}
        y={y}
        width={w}
        height={h}
        rx={10}
      />
      <text className="phone-map__tank-tag" x={x + 8} y={y + 12}>
        {tag}
      </text>
      <g className="phone-map__level">
        <rect x={x + 8} y={y + 17} width={28} height={13} rx={5} />
        <text x={x + 22} y={y + 26.6}>
          {Math.round(level * 100)}%
        </text>
      </g>
      <g className="phone-map__temp">
        <rect x={x + 18} y={y + 34} width={26} height={9} rx={4.5} />
        <text x={x + 31} y={y + 40.6}>
          {temp}
        </text>
      </g>
    </g>
  );
}

function Box({
  x,
  y,
  kind,
  tag,
  tagSide = "below",
}: {
  x: number;
  y: number;
  kind: "pump" | "source" | "dose" | "hx" | "drain" | "air";
  tag: string;
  tagSide?: "below" | "right";
}) {
  const label = (
    <text
      className="phone-map__label"
      x={tagSide === "right" ? x + 12 : x}
      y={tagSide === "right" ? y + 3 : y + 16}
      textAnchor={tagSide === "right" ? "start" : "middle"}
    >
      {tag}
    </text>
  );
  if (kind === "hx") {
    return (
      <g className="phone-map__unit phone-map__unit--hx">
        <rect x={x - 15} y={y - 5} width={30} height={10} rx={2.5} />
        <path d={`M${x - 7} ${y} l2 -2.4 l2 4.8 l2 -4.8 l2 4.8 l2 -2.4`} />
        {label}
      </g>
    );
  }
  return (
    <g className={`phone-map__unit phone-map__unit--${kind}`}>
      {kind === "pump" || kind === "air" ? (
        <circle cx={x} cy={y} r={6.5} />
      ) : (
        <rect x={x - 6.5} y={y - 6.5} width={13} height={13} rx={3} />
      )}
      {kind === "pump" ? (
        <path
          d={`M${x - 2.4} ${y - 3.4} L${x + 3.8} ${y} L${x - 2.4} ${y + 3.4} Z`}
        />
      ) : null}
      {kind === "source" ? (
        <path d={`M${x} ${y - 3.6} q3 3.6 0 6.6 q-3 -3 0 -6.6`} />
      ) : null}
      {kind === "dose" ? (
        <path d={`M${x - 2.6} ${y + 3} L${x + 2.6} ${y - 3}`} />
      ) : null}
      {kind === "drain" ? (
        <path
          d={`M${x} ${y - 3.4} V${y + 2.4} M${x - 2.6} ${y} L${x} ${y + 2.8} L${x + 2.6} ${y}`}
        />
      ) : null}
      {kind === "air" ? (
        <path d={`M${x - 3.4} ${y + 1.6} q3.4 -5 6.8 0`} />
      ) : null}
      {label}
    </g>
  );
}

/** The plant map of the app: one band per reactor, shared lines in risers. */
function MiniMap() {
  return (
    <div className="phone-map">
      <div className="phone-map__head">
        <span className="phone-map__icon" />
        <span className="phone-sk__lines">
          <span className="phone-sk__bar phone-sk__bar--title" />
          <span className="phone-sk__bar phone-sk__bar--sub" />
        </span>
        <span className="phone-map__btn" />
        <span className="phone-map__btn phone-map__btn--full" />
      </div>
      <div className="phone-map__filters">
        <span className="phone-map__filter is-active" />
        <span className="phone-map__filter phone-map__filter--tag">BR-101</span>
        <span className="phone-map__filter phone-map__filter--tag">
          <span className="phone-map__alarm-dot" />
          BR-102
        </span>
      </div>
      <svg className="phone-map__svg" viewBox="0 0 236 300">
        {/* Risers: process water and air */}
        <Flow
          kind="water"
          points={[
            [62, 20],
            [14, 20],
            [14, 210],
            [104, 210],
          ]}
        />
        <Flow
          kind="water"
          points={[
            [14, 76],
            [104, 76],
          ]}
        />
        <Flow
          kind="air"
          points={[
            [26, 278],
            [26, 96],
            [104, 96],
          ]}
        />
        <Flow
          kind="air"
          points={[
            [26, 232],
            [104, 232],
          ]}
        />
        {/* BR-101 band */}
        <Flow
          kind="dose"
          points={[
            [142, 30],
            [142, 58],
          ]}
        />
        <Flow
          kind="jacket"
          points={[
            [116, 108],
            [116, 130],
            [126, 130],
          ]}
        />
        <Flow
          kind="jacket"
          points={[
            [156, 130],
            [160, 130],
            [160, 108],
          ]}
        />
        <Flow
          kind="shut"
          points={[
            [166, 100],
            [186, 100],
            [186, 122],
          ]}
        />
        <Flow
          kind="shut"
          points={[
            [186, 122],
            [214, 122],
          ]}
        />
        {/* BR-102 band */}
        <Flow
          kind="dose"
          points={[
            [142, 162],
            [142, 192],
          ]}
        />
        <Flow
          kind="jacket"
          points={[
            [116, 242],
            [116, 262],
            [126, 262],
          ]}
        />
        <Flow
          kind="jacket"
          points={[
            [156, 262],
            [160, 262],
            [160, 242],
          ]}
        />
        <Flow
          kind="water"
          points={[
            [166, 232],
            [186, 232],
            [186, 252],
            [214, 252],
          ]}
        />

        <Box kind="pump" x={40} y={20} tag="P-101" />
        <Box kind="source" x={72} y={20} tag="WS-101" />
        <Box kind="dose" x={142} y={24} tag="DP-101" tagSide="right" />
        <Box kind="dose" x={142} y={156} tag="DP-102" tagSide="right" />
        <Box kind="hx" x={141} y={130} tag="TCU-101" />
        <Box kind="hx" x={141} y={262} tag="TCU-102" />
        <Box kind="drain" x={214} y={122} tag="DR-101" />
        <Box kind="drain" x={214} y={252} tag="DR-102" />
        <Box kind="air" x={26} y={278} tag="K-101" tagSide="right" />

        <Valve x={62} y={76} label="100%" />
        <Valve x={62} y={210} label="60%" />
        <Valve x={186} y={100} open={false} />
        <Valve x={186} y={232} label="100%" />

        <Tank x={104} y={58} tag="BR-101" level={0.64} temp="31.2°" />
        <Tank x={104} y={192} tag="BR-102" level={0.38} temp="28.5°" alarm />
        <circle cx={14} cy={76} r={2.6} className="phone-map__node" />
        <circle cx={26} cy={232} r={2.6} className="phone-map__node" />
      </svg>
      <div className="phone-map__legend">
        {(["water", "air", "jacket", "dose", "shut"] as const).map((kind) => (
          <span key={kind} className="phone-map__key">
            <span className={`phone-map__swatch phone-map__swatch--${kind}`} />
            <span className="phone-sk__bar" />
          </span>
        ))}
      </div>
    </div>
  );
}

function InboxSkeleton() {
  return (
    <div className="phone-sk phone-sk--inbox">
      <div className="phone-sk__page-head" aria-hidden="true">
        <span className="phone-sk__bar phone-sk__bar--page" />
        <span className="phone-sk__pill phone-inbox__count">2</span>
      </div>
      <div className="phone-sk__list">
        <div className="phone-sk__notif phone-inbox__alarm" aria-hidden="true">
          <span className="phone-inbox__row">
            <span className="phone-inbox__warn" />
            <span className="phone-dev__tag">BR-102</span>
            <span className="phone-sk__bar phone-inbox__time" />
          </span>
          <span className="phone-sk__bar phone-sk__bar--title" />
          <span className="phone-sk__bar phone-sk__bar--body" />
          <span className="phone-sk__bar phone-sk__bar--body-short" />
        </div>
        <div className="phone-sk__notif" aria-hidden="true">
          <span className="phone-sk__notif-dot" />
          <span className="phone-inbox__row">
            <span className="phone-sk__avatar phone-inbox__avatar" />
            <span className="phone-sk__lines">
              <span className="phone-sk__bar phone-sk__bar--title" />
              <span className="phone-sk__bar phone-sk__bar--sub" />
            </span>
          </span>
          <span className="phone-sk__bar phone-sk__bar--body" />
          <span className="phone-sk__bar phone-sk__bar--meta" />
          <span className="phone-sk__actions">
            <span className="phone-sk__btn phone-sk__btn--primary" />
            <span className="phone-sk__btn phone-sk__btn--quiet" />
          </span>
        </div>
        <div className="phone-sk__notif phone-inbox__quiet" aria-hidden="true">
          <span className="phone-sk__bar phone-sk__bar--eyebrow" />
          <span className="phone-sk__bar phone-sk__bar--body" />
          <span className="phone-sk__bar phone-sk__bar--meta" />
        </div>
      </div>
    </div>
  );
}

function AccountSkeleton() {
  return (
    <div className="phone-sk phone-sk--account">
      <div className="phone-sk__page-head" aria-hidden="true">
        <span className="phone-sk__bar phone-sk__bar--page" />
      </div>
      <span
        className="phone-sk__bar phone-sk__bar--section"
        aria-hidden="true"
      />
      <div className="phone-sk__account" aria-hidden="true">
        <span className="phone-sk__avatar" />
        <span className="phone-sk__lines">
          <span className="phone-sk__name-row">
            <span className="phone-sk__bar phone-sk__bar--title" />
            <span className="phone-sk__pill phone-sk__pill--sm" />
          </span>
          <span className="phone-sk__bar phone-sk__bar--sub" />
        </span>
        <span className="phone-sk__logout" />
      </div>
      <span className="phone-sk__add" aria-hidden="true" />
      <div className="phone-sk__icons-card" aria-hidden="true">
        <span className="phone-sk__bar phone-sk__bar--section" />
        <span className="phone-sk__bar phone-sk__bar--body" />
        <span className="phone-sk__bar phone-sk__bar--body-short" />
        <span className="phone-sk__icon-row">
          {[0, 1, 2, 3].map((i) => (
            <span
              key={i}
              className="phone-sk__app-icon"
              data-selected={i === 0}
            />
          ))}
        </span>
      </div>
      <span
        className="phone-sk__bar phone-sk__bar--footer"
        aria-hidden="true"
      />
      <span
        className="phone-sk__bar phone-sk__bar--footer-short"
        aria-hidden="true"
      />
    </div>
  );
}

export default AppPhonePreview;
