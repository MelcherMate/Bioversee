import { useState } from "react";
import { useTranslation } from "react-i18next";
import "./AppPhonePreview.css";
import accountShot from "./screens/app-account.webp";
import blueprintShot from "./screens/app-blueprint.webp";
import inboxShot from "./screens/app-inbox.webp";
import unitsShot from "./screens/app-units.webp";

type PhoneTab = "devices" | "inbox" | "account";
type DevicesMode = "units" | "blueprint";
type ShotId = DevicesMode | "inbox" | "account";

/**
 * Screens of the iOS app with TEST PLANT 1, taken in the iPhone 17 Pro
 * simulator from the app's debug demo (`-BVBlueprintDemo YES
 * -BVBlueprintDemoVariant test`, see ios/README.md).
 */
const SHOTS: { id: ShotId; src: string; altKey: string }[] = [
  { id: "blueprint", src: blueprintShot, altKey: "about.phoneShotBlueprint" },
  { id: "units", src: unitsShot, altKey: "about.phoneShotUnits" },
  { id: "inbox", src: inboxShot, altKey: "about.phoneShotInbox" },
  { id: "account", src: accountShot, altKey: "about.phoneShotAccount" },
];

/** Where the controls sit on the 402 × 874 pt screen, in percent. */
const box = (x: number, y: number, w: number, h: number) => ({
  left: `${(x / 402) * 100}%`,
  top: `${(y / 874) * 100}%`,
  width: `${(w / 402) * 100}%`,
  height: `${(h / 874) * 100}%`,
});
const MODE_BOX: Record<DevicesMode, ReturnType<typeof box>> = {
  units: box(200, 85, 54, 26),
  blueprint: box(255, 85, 71, 26),
};
const TABS: { id: PhoneTab; labelKey: string; box: ReturnType<typeof box> }[] =
  [
    {
      id: "devices",
      labelKey: "about.phoneDevices",
      box: box(31, 793, 109, 49),
    },
    { id: "inbox", labelKey: "about.phoneInbox", box: box(141, 793, 119, 49) },
    {
      id: "account",
      labelKey: "about.phoneAccount",
      box: box(260, 793, 111, 49),
    },
  ];

/** iPhone with the Bioversee app: Devices (plant map or units), Inbox, Account. */
function AppPhonePreview() {
  const { t } = useTranslation();
  const [tab, setTab] = useState<PhoneTab>("devices");
  const [mode, setMode] = useState<DevicesMode>("blueprint");
  const shown: ShotId = tab === "devices" ? mode : tab;

  return (
    <div className="phone-preview">
      <div
        className="phone-preview__frame"
        role="group"
        aria-label={t("about.phoneLabel")}
      >
        <div className="phone-preview__bezel">
          <div className="phone-preview__island" aria-hidden="true" />
          <div className="phone-preview__screen">
            {SHOTS.map((shot) => (
              <img
                key={shot.id}
                className={`phone-preview__shot${shot.id === shown ? " is-active" : ""}`}
                src={shot.src}
                alt={shot.id === shown ? t(shot.altKey) : ""}
                aria-hidden={shot.id === shown ? undefined : true}
                width={804}
                height={1748}
                loading={shot.id === "blueprint" ? "eager" : "lazy"}
                decoding="async"
                draggable={false}
              />
            ))}
            {tab === "devices" ? (
              <div
                className="phone-preview__modes"
                role="group"
                aria-label={t("about.phoneModesLabel")}
              >
                {(["units", "blueprint"] as const).map((value) => (
                  <button
                    key={value}
                    type="button"
                    className="phone-preview__hit"
                    style={MODE_BOX[value]}
                    aria-pressed={mode === value}
                    onClick={() => setMode(value)}
                  >
                    <span className="phone-preview__sr">
                      {value === "units"
                        ? t("about.phoneUnits")
                        : t("about.phoneBlueprint")}
                    </span>
                  </button>
                ))}
              </div>
            ) : null}
            <nav
              className="phone-preview__tabs"
              aria-label={t("about.phoneTabsLabel")}
            >
              {TABS.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className="phone-preview__hit"
                  style={item.box}
                  aria-current={tab === item.id ? "page" : undefined}
                  onClick={() => setTab(item.id)}
                >
                  <span className="phone-preview__sr">{t(item.labelKey)}</span>
                </button>
              ))}
            </nav>
          </div>
        </div>
      </div>
    </div>
  );
}

export default AppPhonePreview;
