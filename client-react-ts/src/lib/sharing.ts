import i18n from "../i18n";
import { supabase } from "./supabase";
import type { Device, DeviceType } from "./devices";
import type { DeviceMemberRole } from "./database.types";

export type ShareRole = Exclude<DeviceMemberRole, "owner">;

export type DeviceRosterMember = {
  member_id: string;
  user_id: string;
  role: DeviceMemberRole;
  display_name: string;
  avatar_url: string | null;
  email: string | null;
  created_at: string;
};

export type RedeemResult = {
  /** `joined` = link accepted immediately; `pending` = legacy / email-style. */
  status?: "joined" | "pending" | "already_member";
  invite_id?: string;
  plant_id?: string;
  device_id?: string;
  type?: DeviceType;
  name: string;
  role: ShareRole;
};

export type ShareLinkRow = {
  id: string;
  plant_id?: string;
  device_id?: string;
  token: string;
  role: ShareRole;
  expires_at: string | null;
  revoked_at: string | null;
  use_count: number;
  max_uses: number | null;
  created_at: string;
};

export type PlantRosterMember = DeviceRosterMember;

const PATH_BY_TYPE: Record<DeviceType, string> = {
  bioreactor: "/dashboard/bioreactor",
  pressure_vessel: "/dashboard/pressure-vessel",
  membrane_bioreactor: "/dashboard/membrane-bioreactor",
  water_purifier: "/dashboard/water-purifier",
  pipe_fitting: "/dashboard",
};

/** Default authenticated home (plant dashboard). */
export const APP_HOME_PATH = "/dashboard";

/** Old top-level process URLs → new /dashboard/… paths. */
const LEGACY_PATH_REDIRECTS: Record<string, string> = {
  "/bioreactor": PATH_BY_TYPE.bioreactor,
  "/pressure-vessel": PATH_BY_TYPE.pressure_vessel,
  "/membrane-bioreactor": PATH_BY_TYPE.membrane_bioreactor,
  "/waterpurifier": PATH_BY_TYPE.water_purifier,
  "/water-purifier": PATH_BY_TYPE.water_purifier,
};

export function pathForDeviceType(type: DeviceType): string {
  return PATH_BY_TYPE[type];
}

export function deviceTypeFromPath(pathname: string): DeviceType | null {
  switch (pathname) {
    case "/dashboard/bioreactor":
    case "/bioreactor":
      return "bioreactor";
    case "/dashboard/pressure-vessel":
    case "/pressure-vessel":
      return "pressure_vessel";
    case "/dashboard/membrane-bioreactor":
    case "/membrane-bioreactor":
      return "membrane_bioreactor";
    case "/dashboard/water-purifier":
    case "/waterpurifier":
    case "/water-purifier":
      return "water_purifier";
    default:
      return null;
  }
}

/** Map a legacy process URL to the current /dashboard/… path, or null. */
export function legacyDashboardRedirect(pathname: string): string | null {
  return LEGACY_PATH_REDIRECTS[pathname] ?? null;
}

export function inviteUrlForToken(token: string): string {
  const origin =
    typeof window !== "undefined" ? window.location.origin : "";
  return `${origin}/invite/${token}`;
}

export function openSharedDeviceUrl(device: Pick<Device, "id" | "type">): string {
  return `${pathForDeviceType(device.type)}?device=${device.id}`;
}

/** Path to open after the current `?device=` is no longer accessible. */
export function fallbackPathAfterLostDevice(
  devices: Array<Pick<Device, "id" | "type">>,
  routeType: DeviceType | null
): string {
  const sameType =
    (routeType && devices.find((device) => device.type === routeType)) || null;
  if (sameType) {
    return `${pathForDeviceType(sameType.type)}?device=${sameType.id}`;
  }
  const first = devices[0];
  if (first) {
    return `${pathForDeviceType(first.type)}?device=${first.id}`;
  }
  return routeType ? pathForDeviceType(routeType) : APP_HOME_PATH;
}

/** Devices the caller can admin (owner/admin membership). */
export async function listShareableDevices(): Promise<Device[]> {
  const { data: memberships, error: memberError } = await supabase
    .from("device_members")
    .select("device_id, role")
    .in("role", ["owner", "admin"]);

  if (memberError) throw memberError;

  const ids = [...new Set((memberships ?? []).map((row) => row.device_id))];
  if (ids.length === 0) return [];

  const { data, error } = await supabase
    .from("devices")
    .select("id, owner_id, type, name, created_at, updated_at")
    .in("id", ids)
    .order("name", { ascending: true });

  if (error) throw error;
  return (data ?? []) as Device[];
}

export function roleLabel(role: string): string {
  switch (role) {
    case "owner":
      return i18n.t("common.owner");
    case "admin":
      return i18n.t("common.admin");
    case "operator":
      return i18n.t("common.operator");
    case "viewer":
      return i18n.t("common.viewer");
    default:
      return role;
  }
}

export async function createShareLink(
  plantId: string,
  role: ShareRole,
  expiresHours = 168
): Promise<string> {
  const { data, error } = await supabase.rpc("create_plant_share_link", {
    p_plant_id: plantId,
    p_role: role,
    p_expires_hours: expiresHours,
    p_max_uses: null,
  });
  if (error) throw error;
  if (!data || typeof data !== "string") {
    throw new Error("Failed to create share link");
  }
  return data;
}

export async function redeemShareLink(token: string): Promise<RedeemResult> {
  const { data, error } = await supabase.rpc("redeem_share_link", {
    p_token: token,
  });
  if (error) throw error;
  const result = data as RedeemResult | null;
  if (!result?.name || !result.role) {
    throw new Error("Invalid redeem response");
  }
  return result;
}

export async function inviteByEmail(
  plantId: string,
  email: string,
  role: ShareRole
): Promise<void> {
  const { error } = await supabase.rpc("invite_plant_member_by_email", {
    p_plant_id: plantId,
    p_email: email,
    p_role: role,
  });
  if (error) throw error;
}

export async function listPlantRoster(
  plantId: string
): Promise<PlantRosterMember[]> {
  const { data, error } = await supabase.rpc("list_plant_roster", {
    p_plant_id: plantId,
  });
  if (error) throw error;
  return (data ?? []) as PlantRosterMember[];
}

/** @deprecated Device rosters follow the plant. Prefer listPlantRoster. */
export async function listDeviceRoster(
  deviceId: string
): Promise<DeviceRosterMember[]> {
  const { data, error } = await supabase.rpc("list_device_roster", {
    p_device_id: deviceId,
  });
  if (error) throw error;
  return (data ?? []) as DeviceRosterMember[];
}

export async function updateMemberRole(
  memberId: string,
  role: ShareRole
): Promise<void> {
  const { error } = await supabase.rpc("update_plant_member_role", {
    p_member_id: memberId,
    p_role: role,
  });
  if (error) throw error;
}

export async function removeMember(memberId: string): Promise<void> {
  const { error } = await supabase.rpc("remove_plant_member", {
    p_member_id: memberId,
  });
  if (error) throw error;
}

export async function leavePlant(plantId: string): Promise<void> {
  const { error } = await supabase.rpc("leave_plant", {
    p_plant_id: plantId,
  });
  if (error) throw error;
}

export async function listActiveShareLinks(
  plantId: string
): Promise<ShareLinkRow[]> {
  const { data, error } = await supabase
    .from("plant_share_links")
    .select(
      "id, plant_id, token, role, expires_at, revoked_at, use_count, max_uses, created_at"
    )
    .eq("plant_id", plantId)
    .is("revoked_at", null)
    .order("created_at", { ascending: false });

  if (error) throw error;
  return (data ?? []) as ShareLinkRow[];
}

export async function revokeShareLink(linkId: string): Promise<void> {
  const { error } = await supabase.rpc("revoke_plant_share_link", {
    p_link_id: linkId,
  });
  if (error) throw error;
}

export const SHARE_ROLE_OPTIONS: {
  value: ShareRole;
  labelKey: string;
  hintKey: string;
}[] = [
  {
    value: "viewer",
    labelKey: "roles.viewer",
    hintKey: "roles.viewerHint",
  },
  {
    value: "operator",
    labelKey: "roles.operator",
    hintKey: "roles.operatorHint",
  },
  {
    value: "admin",
    labelKey: "roles.admin",
    hintKey: "roles.adminHint",
  },
];
