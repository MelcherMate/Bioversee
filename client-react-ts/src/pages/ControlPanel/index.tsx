import { useCallback, useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { HelpCircleOutline } from "react-ionicons";
import { useSearchParams } from "react-router-dom";
import { subscribeOpiNavigation } from "../../lib/opiNavigation";
import { usePlantContext } from "../../lib/PlantContext";
import type { Plant } from "../../lib/plants";
import type { AppUser } from "../../lib/user";
import AiAgentPanel from "./aiAgent/AiAgentPanel";
import AiAgentToggle from "./aiAgent/AiAgentToggle";
import OpiSpotlight from "./aiAgent/OpiSpotlight";
import BlueprintView from "./blueprint/BlueprintView";
import { BLUEPRINT_VIEW, isBlueprintSearch, VIEW_PARAM } from "./blueprintRoute";
import DashboardTutorial from "./DashboardTutorial";
import EditModeToggle from "./EditModeToggle";
import LineViewToggle from "./LineViewToggle";
import Overview, { type DashboardSection } from "./Overview";
import PlantSetupModal from "./PlantSetupModal";
import PlantSidebar from "./PlantSidebar";
import "./ControlPanel.css";

type Tab = "overview" | "blueprint";

type ControlPanelProps = {
  user: AppUser;
};

export default function ControlPanel({ user }: ControlPanelProps) {
  const { t } = useTranslation();
  const {
    plants,
    activePlantId,
    activePlant,
    loading,
    error,
    setActivePlantId,
    refreshPlants,
  } = usePlantContext();
  const [searchParams, setSearchParams] = useSearchParams();
  const tab: Tab = isBlueprintSearch(searchParams) ? "blueprint" : "overview";
  const setTab = useCallback(
    (next: Tab) => {
      setSearchParams((params) => {
        const updated = new URLSearchParams(params);
        if (next === "blueprint") updated.set(VIEW_PARAM, BLUEPRINT_VIEW);
        else updated.delete(VIEW_PARAM);
        return updated;
      });
    },
    [setSearchParams]
  );

  const [editing, setEditing] = useState(false);
  const [focusDeviceId, setFocusDeviceId] = useState<string | null>(null);
  const [overviewSection, setOverviewSection] =
    useState<DashboardSection>("process");
  const [tutorialActive, setTutorialActive] = useState(false);
  const [agentOpen, setAgentOpen] = useState(false);
  const [viewportWidth, setViewportWidth] = useState(() =>
    typeof window !== "undefined" ? window.innerWidth : 1440
  );
  const [manualPlantsCollapsed, setManualPlantsCollapsed] = useState<
    boolean | null
  >(null);
  const [renamingPlant, setRenamingPlant] = useState(false);
  const [plantSetupModal, setPlantSetupModal] = useState<
    { mode: "create" } | { mode: "edit"; plant: Plant } | null
  >(null);

  const openCreatePlantModal = useCallback(() => {
    setPlantSetupModal({ mode: "create" });
  }, []);

  const openEditPlantModal = useCallback((plant: Plant) => {
    setPlantSetupModal({ mode: "edit", plant });
  }, []);

  useEffect(() => {
    const onResize = () => setViewportWidth(window.innerWidth);
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const isStackedPlants = viewportWidth <= 760;
  const hasNoPlantsYet = !loading && plants.length === 0;
  const autoCollapsePlants =
    !isStackedPlants &&
    !hasNoPlantsYet &&
    (viewportWidth <= 1060 || (agentOpen && viewportWidth <= 1320));

  useEffect(() => {
    setManualPlantsCollapsed(null);
  }, [autoCollapsePlants, isStackedPlants]);

  const plantsCollapsed =
    !isStackedPlants &&
    !renamingPlant &&
    !tutorialActive &&
    (manualPlantsCollapsed ?? autoCollapsePlants);

  useEffect(() => {
    if (tab !== "blueprint" && editing) setEditing(false);
  }, [tab, editing]);

  useEffect(() => {
    const qrDevice = searchParams.get("qrDevice");
    if (!qrDevice) return;
    const qrTarget = searchParams.get("qrTarget");
    if (qrTarget !== "loopcheck") {
      setFocusDeviceId(qrDevice);
    }
    setSearchParams(
      (params) => {
        const updated = new URLSearchParams(params);
        updated.delete("qrDevice");
        updated.delete("qrTarget");
        if (qrTarget !== "loopcheck") {
          updated.set(VIEW_PARAM, BLUEPRINT_VIEW);
        }
        return updated;
      },
      { replace: true }
    );
  }, [searchParams, setSearchParams]);

  const onOpenBlueprint = useCallback(
    (deviceId?: string) => {
      setFocusDeviceId(deviceId ?? null);
      setTab("blueprint");
    },
    [setTab]
  );

  const clearFocusDevice = useCallback(() => {
    setFocusDeviceId(null);
  }, []);

  useEffect(() => {
    return subscribeOpiNavigation((nav) => {
      if (nav.plant_id && nav.plant_id !== activePlantId) {
        setActivePlantId(nav.plant_id);
      }

      if (nav.destination === "plants_sidebar") {
        setManualPlantsCollapsed(false);
        return;
      }

      if (nav.destination === "guided_tour") {
        if (nav.target === "start") setTutorialActive(true);
        return;
      }

      if (
        nav.destination === "plant_view" ||
        nav.destination === "unit_controls" ||
        nav.destination === "unit_charts"
      ) {
        setTab("blueprint");
        if (nav.destination === "plant_view") {
          if (nav.edit_mode !== undefined) {
            setEditing(nav.edit_mode);
          }
          if (nav.device_id) {
            setFocusDeviceId(nav.device_id);
          }
        } else {
          setEditing(false);
        }
        return;
      }

      if (
        nav.destination === "dashboard_summary" ||
        nav.destination === "plant_team"
      ) {
        setTab("overview");
        return;
      }

      if (nav.destination === "dashboard_process") {
        setTab("overview");
        setOverviewSection("process");
        return;
      }

      if (
        nav.destination === "dashboard_controllers" ||
        nav.destination === "plc_wizard" ||
        nav.destination === "plc_service" ||
        nav.destination === "plc_terminal" ||
        nav.destination === "qr_labels"
      ) {
        setTab("overview");
        setOverviewSection("controllers");
        return;
      }

      if (nav.destination === "dashboard_alarms") {
        setTab("overview");
        setOverviewSection("alarms");
      }
    });
  }, [activePlantId, setActivePlantId, setTab]);

  return (
    <div
      className={[
        "cp",
        tab === "blueprint" ? "cp--blueprint" : "",
        plantsCollapsed ? "cp--plants-collapsed" : "",
      ]
        .filter(Boolean)
        .join(" ")}
    >
      <div className="cp__layout">
        <PlantSidebar
          plants={plants}
          activePlantId={activePlantId}
          loading={loading}
          collapsed={plantsCollapsed}
          onToggleCollapse={() =>
            setManualPlantsCollapsed((prev) => !(prev ?? autoCollapsePlants))
          }
          onRenamingChange={setRenamingPlant}
          onSelect={setActivePlantId}
          onRefresh={refreshPlants}
          onOpenCreatePlant={openCreatePlantModal}
          onOpenPlantSettings={openEditPlantModal}
        />

        {/* The AI agent panel narrows the main panel when it opens. */}
        <div className="cp-work">
          <section
            className={`cp-main ${editing ? "is-editing" : ""}`}
            aria-label={t("controlPanel.controlPanel")}
          >
            <header className="cp-main__head">
              <h1 className="cp-main__title">
                {tab === "blueprint"
                  ? t("controlPanel.line")
                  : t("controlPanel.controlPanel")}
              </h1>
              <div className="cp-main__tools">
                <button
                  type="button"
                  data-opi="tour-btn"
                  className={`cp-tour-btn${tutorialActive ? " is-active" : ""}`}
                  aria-label={t("tutorial.openGuide")}
                  title={t("tutorial.openGuide")}
                  aria-pressed={tutorialActive}
                  onClick={() => setTutorialActive((open) => !open)}
                >
                  <HelpCircleOutline
                    color="currentColor"
                    height="20px"
                    width="20px"
                  />
                </button>
                {tab === "blueprint" ? (
                  <EditModeToggle
                    active={editing}
                    onToggle={() => setEditing((on) => !on)}
                  />
                ) : null}
                <LineViewToggle
                  active={tab === "blueprint"}
                  onToggle={() =>
                    setTab(tab === "blueprint" ? "overview" : "blueprint")
                  }
                />
                <AiAgentToggle
                  open={agentOpen}
                  onToggle={() => setAgentOpen((open) => !open)}
                />
              </div>
            </header>

            {error && <p className="cp__error">{error}</p>}

            <div className="cp-main__views">
              <div
                className={`cp-main__body ${tab === "overview" ? "is-active" : ""}`}
                role="tabpanel"
                aria-hidden={tab !== "overview"}
              >
                <Overview
                  plant={activePlant}
                  user={user}
                  active={tab === "overview"}
                  section={overviewSection}
                  onSectionChange={setOverviewSection}
                  onOpenBlueprint={onOpenBlueprint}
                  onOpenCreatePlant={openCreatePlantModal}
                  onOpenPlantSettings={openEditPlantModal}
                />
              </div>
              <div
                className={`cp-main__body ${tab === "blueprint" ? "is-active" : ""}`}
                role="tabpanel"
                aria-hidden={tab !== "blueprint"}
              >
                <BlueprintView
                  plantId={activePlantId}
                  user={user}
                  active={tab === "blueprint"}
                  editing={editing}
                  focusDeviceId={focusDeviceId}
                  onFocusConsumed={clearFocusDevice}
                  onOpenCreatePlant={openCreatePlantModal}
                />
              </div>
            </div>
          </section>

          <AiAgentPanel
            open={agentOpen}
            onClose={() => setAgentOpen(false)}
            plantId={activePlantId}
            view={tab === "blueprint" ? "plant_view" : "dashboard"}
            onShowPlantView={() => setTab("blueprint")}
          />
        </div>
      </div>

      <DashboardTutorial
        userId={user.id}
        plantsLoading={loading}
        plantCount={plants.length}
        activePlantId={activePlantId}
        tab={tab}
        editing={editing}
        section={overviewSection}
        active={tutorialActive}
        onActiveChange={setTutorialActive}
        setTab={setTab}
        setEditing={setEditing}
        setSection={setOverviewSection}
      />
      <PlantSetupModal
        open={plantSetupModal !== null}
        mode={plantSetupModal?.mode ?? "create"}
        plant={
          plantSetupModal?.mode === "edit"
            ? (plants.find((p) => p.id === plantSetupModal.plant.id) ??
              plantSetupModal.plant)
            : null
        }
        existingPlants={plants}
        onClose={() => setPlantSetupModal(null)}
        onCreated={async (plantId) => {
          await refreshPlants();
          setActivePlantId(plantId);
        }}
        onSaved={async () => {
          await refreshPlants();
        }}
      />
      <OpiSpotlight />
    </div>
  );
}
