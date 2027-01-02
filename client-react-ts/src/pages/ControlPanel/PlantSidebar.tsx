import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import {
  AddOutline,
  CreateOutline,
  SettingsOutline,
  TrashOutline,
} from "react-ionicons";
import {
  canAdminPlant,
  createMyPlant,
  renameMyPlant,
  type Plant,
} from "../../lib/plants";
import { PLANT_SCALE_TIERS } from "../../lib/plantSettings";
import "../../components/DeviceContextMenu/DeviceContextMenu.css";
import DeletePlantDialog from "./DeletePlantDialog";

type PlantSidebarProps = {
  plants: Plant[];
  activePlantId: string | null;
  loading: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onRenamingChange?: (renaming: boolean) => void;
  onSelect: (id: string) => void;
  onRefresh: () => Promise<unknown>;
  onCreated?: (plantId: string) => void;
  onOpenCreatePlant?: () => void;
  onOpenPlantSettings?: (plant: Plant) => void;
};

function plantMonogram(name: string): string {
  const tokens = name
    .trim()
    .split(/[\s\-_/]+/)
    .filter(Boolean);
  if (tokens.length === 0) return "P";
  if (tokens.length === 1) {
    const chars = Array.from(tokens[0]!);
    const trailingNum = tokens[0]!.match(/(\d{1,2})$/)?.[1];
    if (trailingNum && chars.length > trailingNum.length) {
      return `${chars[0]!.toUpperCase()}${trailingNum}`;
    }
    return chars.slice(0, 2).join("").toUpperCase();
  }
  const last = tokens[tokens.length - 1]!;
  if (/^\d{1,2}[A-Za-z]?$/.test(last)) {
    const prefix = tokens
      .slice(0, Math.min(2, tokens.length - 1))
      .map((w) => Array.from(w)[0] ?? "")
      .join("");
    return `${prefix}${last}`.toUpperCase().slice(0, 4);
  }
  if (tokens.length >= 3 && Array.from(last).length === 1) {
    return tokens
      .slice(0, 2)
      .concat(last)
      .map((w) => Array.from(w)[0] ?? "")
      .join("")
      .toUpperCase();
  }
  return tokens
    .slice(0, 2)
    .map((w) => Array.from(w)[0] ?? "")
    .join("")
    .toUpperCase();
}

function SidebarToggleIcon({ collapsed }: { collapsed: boolean }) {
  return (
    <svg
      width="17"
      height="17"
      viewBox="0 0 18 18"
      fill="none"
      aria-hidden="true"
    >
      <rect
        x="2"
        y="3"
        width="14"
        height="12"
        rx="2.6"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      <line
        x1="6.75"
        y1="3.5"
        x2="6.75"
        y2="14.5"
        stroke="currentColor"
        strokeWidth="1.4"
      />
      {collapsed ? (
        <path
          d="M9.8 7.2L11.8 9L9.8 10.8"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <path
          d="M11.6 7.2L9.6 9L11.6 10.8"
          stroke="currentColor"
          strokeWidth="1.4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      )}
    </svg>
  );
}

type MenuState = {
  plant: Plant;
  x: number;
  y: number;
};

function readCssVar(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  return (
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
    fallback
  );
}

export default function PlantSidebar({
  plants,
  activePlantId,
  loading,
  collapsed = false,
  onToggleCollapse,
  onRenamingChange,
  onSelect,
  onRefresh,
  onCreated,
  onOpenCreatePlant,
  onOpenPlantSettings,
}: PlantSidebarProps) {
  const { t } = useTranslation();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState("");
  /** The plant in the delete dialog. */
  const [deleting, setDeleting] = useState<Plant | null>(null);
  const renameRef = useRef<HTMLInputElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);

  const updateRenamingId = (next: string | null) => {
    setRenamingId(next);
    onRenamingChange?.(next !== null);
  };

  useEffect(() => {
    if (!renamingId) return;
    const input = renameRef.current;
    input?.focus();
    input?.select();
  }, [renamingId]);

  useEffect(() => {
    if (!menu) return;
    const onPointer = (event: MouseEvent) => {
      if (
        menuRef.current &&
        event.target instanceof Node &&
        !menuRef.current.contains(event.target)
      ) {
        setMenu(null);
      }
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenu(null);
    };
    document.addEventListener("mousedown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, [menu]);

  const startRename = (plant: Plant) => {
    if (plant.role !== "owner") return;
    setMenu(null);
    onSelect(plant.id);
    updateRenamingId(plant.id);
    setRenameDraft(plant.name);
    setError(null);
  };

  const commitRename = async (plant: Plant) => {
    const name = renameDraft.trim();
    updateRenamingId(null);
    if (!name || name === plant.name) {
      setRenameDraft(plant.name);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await renameMyPlant(plant.id, name);
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
      setRenameDraft(plant.name);
    } finally {
      setBusy(false);
    }
  };

  const onDelete = (plant: Plant) => {
    setMenu(null);
    if (plant.role !== "owner") return;
    setError(null);
    setDeleting(plant);
  };

  /** After the dialog deleted the plant: show another one (if any is left). */
  const onDeleted = async (plantId: string) => {
    const next =
      activePlantId === plantId
        ? (plants.find((p) => p.id !== plantId) ?? null)
        : null;
    setDeleting(null);
    if (next) onSelect(next.id);
    try {
      await onRefresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  };

  const onAdd = async () => {
    if (busy) return;
    if (onOpenCreatePlant) {
      setError(null);
      onOpenCreatePlant();
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const id = await createMyPlant(t("controlPanel.defaultPlantName"));
      await onRefresh();
      onSelect(id);
      updateRenamingId(id);
      setRenameDraft(t("controlPanel.defaultPlantName"));
      onCreated?.(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  };

  const iconColor = readCssVar("--bv-text", "#1d1d1f");
  const dangerColor = readCssVar("--bv-danger", "#b42318");

  return (
    <aside
      className={`cp-plants${collapsed ? " is-collapsed" : ""}`}
      data-opi="plants-sidebar"
      role="navigation"
      aria-label={t("controlPanel.plants")}
    >
      <header className="cp-plants__head">
        {collapsed ? (
          onToggleCollapse ? (
            <button
              type="button"
              className="cp-plants__collapse-btn"
              aria-label={t("controlPanel.expandPlants")}
              title={t("controlPanel.expandPlants")}
              aria-expanded={false}
              onClick={onToggleCollapse}
            >
              <SidebarToggleIcon collapsed />
            </button>
          ) : null
        ) : (
          <>
            <h2 className="cp-plants__title">{t("controlPanel.plants")}</h2>
            <div className="cp-plants__actions">
              <button
                type="button"
                className="cp-plants__add-btn"
                data-tour="new-plant"
                disabled={busy}
                title={t("controlPanel.addPlant")}
                onClick={() => void onAdd()}
              >
                <span className="cp-plants__add-icon" aria-hidden>
                  <AddOutline color="currentColor" height="15px" width="15px" />
                </span>
                <span className="cp-plants__add-label">
                  {t("controlPanel.addPlant")}
                </span>
              </button>
              {onToggleCollapse ? (
                <button
                  type="button"
                  className="cp-plants__collapse-btn"
                  aria-label={t("controlPanel.collapsePlants")}
                  title={t("controlPanel.collapsePlants")}
                  aria-expanded={true}
                  onClick={onToggleCollapse}
                >
                  <SidebarToggleIcon collapsed={false} />
                </button>
              ) : null}
            </div>
          </>
        )}
      </header>

      <div className="cp-plants__body">
        {collapsed ? (
          <button
            type="button"
            className="cp-plants__add-btn cp-plants__add-btn--rail"
            data-tour="new-plant"
            disabled={busy}
            aria-label={t("controlPanel.addPlant")}
            title={t("controlPanel.addPlant")}
            onClick={() => void onAdd()}
          >
            <span className="cp-plants__add-icon" aria-hidden>
              <AddOutline color="currentColor" height="17px" width="17px" />
            </span>
          </button>
        ) : null}

        {error && !collapsed && <p className="cp-plants__error">{error}</p>}

        <ul
          className="cp-plants__list"
          role="listbox"
          aria-label={t("controlPanel.plants")}
        >
          {loading && plants.length === 0 ? (
            <li className="cp-plants__empty">{t("common.loading")}</li>
          ) : plants.length === 0 ? (
            <li className="cp-plants__empty">{t("controlPanel.noPlants")}</li>
          ) : (
            plants.map((plant) => {
              const active = plant.id === activePlantId;
              const renaming = renamingId === plant.id;
              return (
                <li key={plant.id}>
                  {renaming ? (
                    <input
                      ref={renameRef}
                      data-tour="plant-rename-input"
                      className="cp-plants__item cp-plants__item-input is-active"
                      value={renameDraft}
                      maxLength={80}
                      disabled={busy}
                      aria-label={t("controlPanel.renamePlant")}
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onBlur={() => void commitRename(plant)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") e.currentTarget.blur();
                        if (e.key === "Escape") {
                          setRenameDraft(plant.name);
                          updateRenamingId(null);
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      aria-label={plant.name}
                      title={`${plant.name} · ${t(PLANT_SCALE_TIERS[plant.settings.scale].labelKey)} · ${plant.settings.pipingStandard}`}
                      data-plant-id={plant.id}
                      data-tour={active ? "active-plant-item" : undefined}
                      className={`cp-plants__item ${active ? "is-active" : ""}`}
                      onClick={() => onSelect(plant.id)}
                      onContextMenu={(e) => {
                        if (!canAdminPlant(plant.role)) return;
                        e.preventDefault();
                        onSelect(plant.id);
                        setMenu({ plant, x: e.clientX, y: e.clientY });
                      }}
                    >
                      <span className="cp-plants__item-dot" aria-hidden />
                      <span className="cp-plants__item-monogram" aria-hidden>
                        {plantMonogram(plant.name)}
                      </span>
                      <span className="cp-plants__item-name">{plant.name}</span>
                      <span className="cp-plants__item-scale" aria-hidden>
                        {t(PLANT_SCALE_TIERS[plant.settings.scale].shortLabelKey)}
                      </span>
                    </button>
                  )}
                </li>
              );
            })
          )}
        </ul>
      </div>

      {menu
        ? createPortal(
            <div
              ref={menuRef}
              className="device-ctx"
              style={{
                left: Math.min(menu.x, window.innerWidth - 212),
                top: Math.min(menu.y, window.innerHeight - 140),
              }}
              role="menu"
              aria-label={t("controlPanel.plantMenu", { name: menu.plant.name })}
            >
              <p className="device-ctx__name">{menu.plant.name}</p>
              {onOpenPlantSettings ? (
                <button
                  type="button"
                  className="device-ctx__item"
                  role="menuitem"
                  onClick={() => {
                    const target = menu.plant;
                    setMenu(null);
                    onSelect(target.id);
                    onOpenPlantSettings(target);
                  }}
                >
                  <SettingsOutline
                    color={iconColor}
                    height="16px"
                    width="16px"
                  />
                  <span>{t("controlPanel.plantSettings")}</span>
                </button>
              ) : null}
              {menu.plant.role === "owner" ? (
                <>
                  <button
                    type="button"
                    className="device-ctx__item"
                    role="menuitem"
                    onClick={() => startRename(menu.plant)}
                  >
                    <CreateOutline
                      color={iconColor}
                      height="16px"
                      width="16px"
                    />
                    <span>{t("controlPanel.rename")}</span>
                  </button>
                  <button
                    type="button"
                    className="device-ctx__item device-ctx__item--danger"
                    role="menuitem"
                    onClick={() => onDelete(menu.plant)}
                  >
                    <TrashOutline
                      color={dangerColor}
                      height="16px"
                      width="16px"
                    />
                    <span>{t("controlPanel.deletePlant")}</span>
                  </button>
                </>
              ) : null}
            </div>,
            document.body
          )
        : null}

      <DeletePlantDialog
        plant={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={onDeleted}
      />
    </aside>
  );
}
