import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import {
  CreateOutline,
  ExitOutline,
  SettingsOutline,
  ShareSocialOutline,
  TrashOutline,
} from "react-ionicons";
import {
  canAdminDevice,
  type AccessibleDevice,
} from "../../lib/devices";
import { parsePlantTag } from "../../lib/plantTags";
import "./DeviceContextMenu.css";

type DeviceContextMenuProps = {
  device: AccessibleDevice;
  x: number;
  y: number;
  onClose: () => void;
  onSettings: (device: AccessibleDevice) => void;
  onShare: (device: AccessibleDevice) => void;
  onDelete: (device: AccessibleDevice) => void;
  onLeave: (device: AccessibleDevice) => void;
  /** Optional quick rename (e.g. Blueprint edit mode). */
  onRename?: (device: AccessibleDevice) => void;
  /** Optional AutoCAD Plant 3D-style P&ID tag assignment. */
  onAssignTag?: (device: AccessibleDevice) => void;
  /** Optional Aspen Plus-style upstream pipe alignment. */
  onAlignUpstream?: (device: AccessibleDevice) => void;
};

function readCssVar(name: string, fallback: string): string {
  if (typeof document === "undefined") return fallback;
  return (
    getComputedStyle(document.documentElement).getPropertyValue(name).trim() ||
    fallback
  );
}

function DeviceContextMenu({
  device,
  x,
  y,
  onClose,
  onSettings,
  onShare,
  onDelete,
  onLeave,
  onRename,
  onAssignTag,
  onAlignUpstream,
}: DeviceContextMenuProps) {
  const { t } = useTranslation();
  const ref = useRef<HTMLDivElement | null>(null);
  const canAdmin = canAdminDevice(device.role);
  const tag = parsePlantTag(device.config);
  const iconColor = readCssVar("--bv-text", "#1d1d1f");
  const dangerColor = readCssVar("--bv-danger", "#b42318");

  useEffect(() => {
    const handlePointer = (event: MouseEvent) => {
      if (
        ref.current &&
        event.target instanceof Node &&
        !ref.current.contains(event.target)
      ) {
        onClose();
      }
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("mousedown", handlePointer);
    document.addEventListener("keydown", handleKey);
    return () => {
      document.removeEventListener("mousedown", handlePointer);
      document.removeEventListener("keydown", handleKey);
    };
  }, [onClose]);

  const menuWidth = 216;
  const left = Math.min(x, window.innerWidth - menuWidth - 12);
  const top = Math.min(y, window.innerHeight - 310);

  return (
    <div
      ref={ref}
      className="device-ctx"
      style={{ left, top }}
      role="menu"
      aria-label={t("deviceMenu.options", { name: device.name })}
    >
      <p className="device-ctx__name">
        {tag ? `${tag.full} · ${device.name}` : device.name}
      </p>
      {canAdmin && onAssignTag ? (
        <button
          type="button"
          className="device-ctx__item"
          role="menuitem"
          onClick={() => {
            onAssignTag(device);
            onClose();
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1.5"
              y="3.5"
              width="13"
              height="9"
              rx="1.8"
              stroke={iconColor}
              strokeWidth="1.4"
            />
            <path
              d="M5.2 6.2L4.4 9.8M8.1 6.2L7.3 9.8M4.1 7.3H8.5M3.9 8.8H8.3M10.4 6.5H12.1M10.4 9.5H12.1"
              stroke={iconColor}
              strokeWidth="1.3"
              strokeLinecap="round"
            />
          </svg>
          {t("tagging.assignTag")}
        </button>
      ) : null}
      {onAlignUpstream ? (
        <button
          type="button"
          className="device-ctx__item"
          role="menuitem"
          onClick={() => {
            onAlignUpstream(device);
            onClose();
          }}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 16 16"
            fill="none"
            aria-hidden="true"
          >
            <rect
              x="1.5"
              y="4.5"
              width="4"
              height="7"
              rx="1"
              stroke={iconColor}
              strokeWidth="1.4"
            />
            <rect
              x="10.5"
              y="4.5"
              width="4"
              height="7"
              rx="1"
              stroke={iconColor}
              strokeWidth="1.4"
            />
            <path
              d="M5.5 8H10.5M8.4 6.1L10.3 8L8.4 9.9"
              stroke={iconColor}
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          {t("controlPanel.alignUpstream")}
        </button>
      ) : null}
      <button
        type="button"
        className="device-ctx__item"
        role="menuitem"
        onClick={() => {
          onSettings(device);
          onClose();
        }}
      >
        <SettingsOutline
          color={iconColor}
          height="16px"
          width="16px"
          title=""
        />
        {t("deviceMenu.settings")}
      </button>
      {canAdmin && onRename ? (
        <button
          type="button"
          className="device-ctx__item"
          role="menuitem"
          onClick={() => {
            onRename(device);
            onClose();
          }}
        >
          <CreateOutline
            color={iconColor}
            height="16px"
            width="16px"
            title=""
          />
          {t("deviceMenu.rename")}
        </button>
      ) : null}
      {canAdmin ? (
        <button
          type="button"
          className="device-ctx__item"
          role="menuitem"
          onClick={() => {
            onShare(device);
            onClose();
          }}
        >
          <ShareSocialOutline
            color={iconColor}
            height="16px"
            width="16px"
            title=""
          />
          {t("deviceMenu.share")}
        </button>
      ) : null}
      {device.isOwner ? (
        <button
          type="button"
          className="device-ctx__item device-ctx__item--danger"
          role="menuitem"
          onClick={() => {
            onDelete(device);
            onClose();
          }}
        >
          <TrashOutline
            color={dangerColor}
            height="16px"
            width="16px"
            title=""
          />
          {t("deviceMenu.delete")}
        </button>
      ) : (
        <button
          type="button"
          className="device-ctx__item device-ctx__item--danger"
          role="menuitem"
          onClick={() => {
            onLeave(device);
            onClose();
          }}
        >
          <ExitOutline
            color={dangerColor}
            height="16px"
            width="16px"
            title=""
          />
          {t("deviceMenu.leave")}
        </button>
      )}
    </div>
  );
}

export default DeviceContextMenu;
