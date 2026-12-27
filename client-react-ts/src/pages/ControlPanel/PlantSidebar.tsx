import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { AddOutline, CreateOutline, TrashOutline } from "react-ionicons";
import { createMyPlant, renameMyPlant, type Plant } from "../../lib/plants";
import "../../components/DeviceContextMenu/DeviceContextMenu.css";
import DeletePlantDialog from "./DeletePlantDialog";

type PlantSidebarProps = {
  plants: Plant[];
  activePlantId: string | null;
  loading: boolean;
  onSelect: (id: string) => void;
  onRefresh: () => Promise<unknown>;
  onCreated?: (plantId: string) => void;
};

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
  onSelect,
  onRefresh,
  onCreated,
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
    setRenamingId(plant.id);
    setRenameDraft(plant.name);
    setError(null);
  };

  const commitRename = async (plant: Plant) => {
    const name = renameDraft.trim();
    setRenamingId(null);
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
    setBusy(true);
    setError(null);
    try {
      const id = await createMyPlant(t("controlPanel.defaultPlantName"));
      await onRefresh();
      onSelect(id);
      setRenamingId(id);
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
      className="cp-plants"
      role="navigation"
      aria-label={t("controlPanel.plants")}
    >
      <header className="cp-plants__head">
        <h2 className="cp-plants__title">{t("controlPanel.plants")}</h2>
        <div className="cp-plants__actions">
          <button
            type="button"
            className="cp-plants__add-btn"
            data-tour="new-plant"
            disabled={busy}
            onClick={() => void onAdd()}
          >
            <span className="cp-plants__add-icon" aria-hidden>
              <AddOutline color="currentColor" height="15px" width="15px" />
            </span>
            <span>{t("controlPanel.addPlant")}</span>
          </button>
        </div>
      </header>

      <div className="cp-plants__body">
        {error && <p className="cp-plants__error">{error}</p>}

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
                          setRenamingId(null);
                        }
                      }}
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <button
                      type="button"
                      role="option"
                      aria-selected={active}
                      data-tour={active ? "active-plant-item" : undefined}
                      className={`cp-plants__item ${active ? "is-active" : ""}`}
                      onClick={() => onSelect(plant.id)}
                      onContextMenu={(e) => {
                        if (plant.role !== "owner") return;
                        e.preventDefault();
                        onSelect(plant.id);
                        setMenu({ plant, x: e.clientX, y: e.clientY });
                      }}
                    >
                      <span className="cp-plants__item-dot" aria-hidden />
                      <span className="cp-plants__item-name">{plant.name}</span>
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
              <button
                type="button"
                className="device-ctx__item"
                role="menuitem"
                onClick={() => startRename(menu.plant)}
              >
                <CreateOutline color={iconColor} height="16px" width="16px" />
                <span>{t("controlPanel.rename")}</span>
              </button>
              <button
                type="button"
                className="device-ctx__item device-ctx__item--danger"
                role="menuitem"
                onClick={() => onDelete(menu.plant)}
              >
                <TrashOutline color={dangerColor} height="16px" width="16px" />
                <span>{t("controlPanel.deletePlant")}</span>
              </button>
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
