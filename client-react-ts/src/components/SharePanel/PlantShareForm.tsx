import { FormEvent, useCallback, useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "react-i18next";
import { CloseOutline, LinkOutline, PersonAddOutline } from "react-ionicons";
import { notifyDevicesChanged } from "../../lib/onboarding";
import { canAdminPlant, type Plant } from "../../lib/plants";
import {
  SHARE_ROLE_OPTIONS,
  createShareLink,
  inviteByEmail,
  inviteUrlForToken,
  leavePlant,
  listActiveShareLinks,
  listPlantRoster,
  removeMember,
  revokeShareLink,
  roleLabel,
  updateMemberRole,
  type PlantRosterMember,
  type ShareRole,
} from "../../lib/sharing";
import type { AppUser } from "../../lib/user";
import SegmentedControl from "../SegmentedControl";
import { ToastStack, useToasts, type ToastTone } from "../Toast";

type PlantShareFormProps = {
  user: AppUser;
  plant: Plant;
  onChanged?: () => void | Promise<void>;
  onLeft?: () => void;
  className?: string;
};

type CapItem = {
  key: string;
  allow: boolean;
};

const ROLE_CAPS: Record<ShareRole, CapItem[]> = {
  viewer: [
    { key: "share.capViewLive", allow: true },
    { key: "share.capViewSettings", allow: true },
    { key: "share.capChangeControls", allow: false },
    { key: "share.capManageTeam", allow: false },
  ],
  operator: [
    { key: "share.capViewLive", allow: true },
    { key: "share.capViewSettings", allow: true },
    { key: "share.capChangeControls", allow: true },
    { key: "share.capManageTeam", allow: false },
  ],
  admin: [
    { key: "share.capViewLive", allow: true },
    { key: "share.capViewSettings", allow: true },
    { key: "share.capChangeControls", allow: true },
    { key: "share.capManageTeam", allow: true },
  ],
};

function errorMessage(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  if (
    err &&
    typeof err === "object" &&
    "message" in err &&
    typeof (err as { message: unknown }).message === "string"
  ) {
    return (err as { message: string }).message;
  }
  return fallback;
}

async function copyText(text: string): Promise<void> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return;
    }
  } catch {
    /* fall through to legacy copy */
  }

  const area = document.createElement("textarea");
  area.value = text;
  area.setAttribute("readonly", "");
  area.style.position = "fixed";
  area.style.top = "0";
  area.style.left = "0";
  area.style.opacity = "0";
  document.body.appendChild(area);
  area.focus();
  area.select();
  const ok = document.execCommand("copy");
  document.body.removeChild(area);
  if (!ok) throw new Error("Clipboard unavailable");
}

function RoleCapabilities({ role }: { role: ShareRole }) {
  const { t } = useTranslation();
  const caps = ROLE_CAPS[role];

  return (
    <ul key={role} className="share-panel__caps" aria-live="polite">
      {caps.map((cap, index) => (
        <li
          key={cap.key}
          className={`share-panel__cap${cap.allow ? " is-allow" : " is-deny"}`}
          style={{ animationDelay: `${index * 45}ms` }}
        >
          <span className="share-panel__cap-mark" aria-hidden>
            {cap.allow ? "✓" : "–"}
          </span>
          <span>{t(cap.key)}</span>
        </li>
      ))}
    </ul>
  );
}

export default function PlantShareForm({
  user,
  plant,
  onChanged,
  onLeft,
  className,
}: PlantShareFormProps) {
  const { t } = useTranslation();
  const { toasts, push, dismiss } = useToasts();
  const canAdmin = canAdminPlant(plant.role);
  const [inviteRole, setInviteRole] = useState<ShareRole>("viewer");
  const [linkRole, setLinkRole] = useState<"viewer" | "operator">("viewer");
  const [email, setEmail] = useState("");
  const [roster, setRoster] = useState<PlantRosterMember[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [inviteUrl, setInviteUrl] = useState<string | null>(null);
  const [linkSharing, setLinkSharing] = useState(false);
  const [activeLinkIds, setActiveLinkIds] = useState<string[]>([]);

  const notify = useCallback(
    (tone: ToastTone, title: string, detail?: string) => {
      const cleaned = detail?.trim();
      push(tone, title, cleaned && cleaned !== title ? cleaned : undefined);
    },
    [push]
  );

  const applyLinks = useCallback(
    (links: Awaited<ReturnType<typeof listActiveShareLinks>>) => {
      setActiveLinkIds(links.map((link) => link.id));
      if (links.length === 0) return;
      setLinkSharing(true);
      const newest = links[0];
      if (newest?.token) {
        setInviteUrl(inviteUrlForToken(newest.token));
      }
      if (newest?.role === "operator" || newest?.role === "viewer") {
        setLinkRole(newest.role);
      }
    },
    []
  );

  const refreshAccess = useCallback(async () => {
    const members = await listPlantRoster(plant.id);
    setRoster(members);
    if (canAdminPlant(plant.role)) {
      applyLinks(await listActiveShareLinks(plant.id));
    } else {
      setActiveLinkIds([]);
    }
  }, [applyLinks, plant.id, plant.role]);

  useEffect(() => {
    let cancelled = false;
    setCopied(false);
    setInviteUrl(null);
    setLinkSharing(false);
    setActiveLinkIds([]);
    setEmail("");
    setInviteRole("viewer");
    setLinkRole("viewer");
    setLoading(true);

    void (async () => {
      try {
        const members = await listPlantRoster(plant.id);
        if (cancelled) return;
        setRoster(members);
        if (canAdminPlant(plant.role)) {
          const links = await listActiveShareLinks(plant.id);
          if (cancelled) return;
          applyLinks(links);
        }
      } catch (err) {
        if (cancelled) return;
        notify(
          "error",
          errorMessage(err, t("share.failedLoadRoster"))
        );
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [applyLinks, plant.id, plant.role, t, notify]);

  useEffect(() => {
    const id = window.setInterval(() => {
      void refreshAccess().catch(() => {
        /* ignore transient poll errors */
      });
    }, 8000);
    return () => window.clearInterval(id);
  }, [refreshAccess]);

  const retireLinks = async () => {
    if (activeLinkIds.length === 0) return;
    const ids = [...activeLinkIds];
    setActiveLinkIds([]);
    setInviteUrl(null);
    setCopied(false);
    await Promise.all(ids.map((id) => revokeShareLink(id)));
  };

  const onCopyLink = async () => {
    if (!canAdmin || busyId) return;
    setBusyId("link");
    setCopied(false);
    try {
      let url = inviteUrl;
      if (!url) {
        const token = await createShareLink(plant.id, linkRole);
        url = inviteUrlForToken(token);
        setInviteUrl(url);
        applyLinks(await listActiveShareLinks(plant.id));
      }
      try {
        await copyText(url);
        setCopied(true);
        notify("success", t("share.linkCopied"), t("share.linkCopiedMsg"));
        window.setTimeout(() => setCopied(false), 2200);
      } catch {
        notify("success", t("share.linkReadyTitle"), t("share.linkReadyMsg"));
      }
    } catch (err) {
      notify("error", t("share.couldNotCreateLink"), errorMessage(err, ""));
    } finally {
      setBusyId(null);
    }
  };

  const onChangeLinkRole = async (next: "viewer" | "operator") => {
    if (next === linkRole || busyId) return;
    setLinkRole(next);
    setInviteUrl(null);
    setCopied(false);
    if (activeLinkIds.length === 0) return;
    setBusyId("link-role");
    try {
      await retireLinks();
    } catch (err) {
      notify("error", t("share.couldNotRevoke"), errorMessage(err, ""));
    } finally {
      setBusyId(null);
    }
  };

  const onToggleLinkSharing = async (next: boolean) => {
    if (!canAdmin || busyId) return;
    if (next) {
      setLinkSharing(true);
      return;
    }

    setBusyId("link-off");
    try {
      await retireLinks();
      setLinkSharing(false);
      notify("success", t("share.linkSharingOff"));
    } catch (err) {
      notify("error", t("share.couldNotRevoke"), errorMessage(err, ""));
    } finally {
      setBusyId(null);
    }
  };

  const onInviteEmail = async (event: FormEvent) => {
    event.preventDefault();
    if (!canAdmin || !email.trim() || busyId) return;
    setBusyId("invite");
    try {
      const trimmed = email.trim();
      await inviteByEmail(plant.id, trimmed, inviteRole);
      setEmail("");
      notify("success", t("share.invite"), t("share.inviteSent", { email: trimmed }));
      await refreshAccess();
      await onChanged?.();
    } catch (err) {
      notify("error", t("share.inviteFailed"), errorMessage(err, ""));
    } finally {
      setBusyId(null);
    }
  };

  const onChangeRole = async (member: PlantRosterMember, next: ShareRole) => {
    if (!canAdmin || member.role === "owner" || busyId) return;
    if (member.role === next) return;

    const previous = member.role;
    setRoster((list) =>
      list.map((row) =>
        row.member_id === member.member_id ? { ...row, role: next } : row
      )
    );
    setBusyId(member.member_id);
    try {
      await updateMemberRole(member.member_id, next);
      notify(
        "success",
        t("share.permissionUpdated"),
        t("share.permissionUpdatedDetail", {
          name: member.display_name,
          role: roleLabel(next),
        })
      );
      notifyDevicesChanged();
      await onChanged?.();
    } catch (err) {
      setRoster((list) =>
        list.map((row) =>
          row.member_id === member.member_id
            ? { ...row, role: previous }
            : row
        )
      );
      notify("error", t("share.couldNotUpdateRole"), errorMessage(err, ""));
    } finally {
      setBusyId(null);
    }
  };

  const onRemove = async (member: PlantRosterMember) => {
    if (!canAdmin || member.role === "owner" || busyId) return;
    setBusyId(member.member_id);
    try {
      await removeMember(member.member_id);
      setRoster((list) =>
        list.filter((row) => row.member_id !== member.member_id)
      );
      notify(
        "success",
        t("share.memberRemoved"),
        t("share.memberRemovedDetail", { name: member.display_name })
      );
      notifyDevicesChanged();
      await onChanged?.();
    } catch (err) {
      notify("error", t("share.couldNotRemove"), errorMessage(err, ""));
      await refreshAccess().catch(() => undefined);
    } finally {
      setBusyId(null);
    }
  };

  const onLeave = async () => {
    if (plant.role === "owner" || busyId) return;
    setBusyId("leave");
    try {
      await leavePlant(plant.id);
      notify("success", t("share.leftPlant"));
      notifyDevicesChanged();
      await onChanged?.();
      onLeft?.();
    } catch (err) {
      notify("error", t("share.couldNotLeave"), errorMessage(err, ""));
    } finally {
      setBusyId(null);
    }
  };

  const roleOptions = SHARE_ROLE_OPTIONS.map((option) => ({
    value: option.value,
    label: t(option.labelKey),
  }));

  const linkRoleOptions = SHARE_ROLE_OPTIONS.filter(
    (option) => option.value === "viewer" || option.value === "operator"
  ).map((option) => ({
    value: option.value,
    label: t(option.labelKey),
  }));

  return (
    <div
      className={
        className ? `share-panel__body ${className}` : "share-panel__body"
      }
    >
      {canAdmin ? (
        <div className="share-panel__invite">
          <form className="share-panel__invite-form" onSubmit={onInviteEmail}>
            <label className="share-panel__label" htmlFor={`share-email-${plant.id}`}>
              {t("share.inviteByEmail")}
            </label>
            <div className="share-panel__invite-row">
              <div className="share-panel__invite-field">
                <span className="share-panel__invite-icon" aria-hidden>
                  <PersonAddOutline
                    color="currentColor"
                    height="15px"
                    width="15px"
                  />
                </span>
                <input
                  id={`share-email-${plant.id}`}
                  type="email"
                  className="share-panel__input"
                  placeholder={t("share.emailPlaceholder")}
                  value={email}
                  onChange={(event) => setEmail(event.target.value)}
                  disabled={Boolean(busyId)}
                  required
                  autoComplete="email"
                />
              </div>
              <button
                type="submit"
                className="share-panel__invite-send"
                disabled={Boolean(busyId) || !email.trim()}
              >
                {t("share.invite")}
              </button>
            </div>
          </form>

          <div className="share-panel__perm">
            <p className="share-panel__label">{t("share.accessLevel")}</p>
            <SegmentedControl
              className="share-panel__segment"
              aria-label={t("share.accessLevel")}
              shape="rounded"
              accent
              value={inviteRole}
              disabled={Boolean(busyId)}
              onChange={(value) => setInviteRole(value as ShareRole)}
              options={roleOptions}
            />
            <RoleCapabilities role={inviteRole} />
          </div>

          <div className="share-panel__general">
            <div className="share-panel__general-row">
              <p className="share-panel__general-title">
                {t("share.anyoneWithLink")}
              </p>
              <button
                type="button"
                className={`share-panel__toggle${linkSharing ? " is-on" : ""}`}
                role="switch"
                aria-checked={linkSharing}
                aria-label={t("share.anyoneWithLink")}
                disabled={Boolean(busyId)}
                onClick={() => void onToggleLinkSharing(!linkSharing)}
              >
                <span className="share-panel__toggle-thumb" />
              </button>
            </div>

            {linkSharing ? (
              <div className="share-panel__link-box">
                <SegmentedControl
                  className="share-panel__segment"
                  aria-label={t("share.linkAccessLevel")}
                  shape="rounded"
                  accent
                  value={linkRole}
                  disabled={Boolean(busyId)}
                  onChange={(value) =>
                    void onChangeLinkRole(value as "viewer" | "operator")
                  }
                  options={linkRoleOptions}
                />
                <button
                  type="button"
                  className="share-panel__copy"
                  onClick={() => void onCopyLink()}
                  disabled={Boolean(busyId)}
                >
                  <LinkOutline color="currentColor" height="15px" width="15px" />
                  <span>
                    {busyId === "link"
                      ? t("share.copyingLink")
                      : copied
                        ? t("share.linkCopied")
                        : t("share.copyLink")}
                  </span>
                </button>
                {inviteUrl ? (
                  <input
                    className="share-panel__link-field"
                    value={inviteUrl}
                    readOnly
                    aria-label={t("share.copyLink")}
                    onFocus={(event) => event.currentTarget.select()}
                    onClick={(event) => event.currentTarget.select()}
                  />
                ) : null}
              </div>
            ) : null}
          </div>
        </div>
      ) : (
        <p className="share-panel__hint">{t("share.viewOnlyHint")}</p>
      )}

      <div className="share-panel__team">
        <div className="share-panel__team-head">
          <p className="share-panel__label">{t("share.teamList")}</p>
          <span className="share-panel__count">{roster.length}</span>
        </div>

        {loading ? (
          <p className="share-panel__muted">{t("share.loadingRoster")}</p>
        ) : roster.length === 0 ? (
          <p className="share-panel__muted">{t("share.onlyYou")}</p>
        ) : (
          <ul className="share-panel__list">
            {roster.map((member) => {
              const isSelf = member.user_id === user.id;
              const isOwnerRole = member.role === "owner";
              const memberBusy = busyId === member.member_id;
              return (
                <li key={member.member_id} className="share-panel__member">
                  <div className="share-panel__member-top">
                    <img
                      className="share-panel__avatar"
                      src={
                        member.avatar_url ||
                        `https://api.dicebear.com/7.x/initials/svg?seed=${encodeURIComponent(
                          member.display_name
                        )}`
                      }
                      alt=""
                    />
                    <div className="share-panel__person-text">
                      <p className="share-panel__name">
                        {member.display_name}
                        {isSelf ? (
                          <span className="share-panel__you">
                            {" "}
                            {t("common.you")}
                          </span>
                        ) : null}
                      </p>
                      <p className="share-panel__meta">
                        {member.email ?? t("common.noEmail")}
                      </p>
                    </div>

                    {isOwnerRole ? (
                      <span className="share-panel__pill">
                        {t("common.owner")}
                      </span>
                    ) : null}

                    {!isOwnerRole && canAdmin ? (
                      <button
                        type="button"
                        className="share-panel__remove"
                        disabled={Boolean(busyId)}
                        aria-label={t("common.remove")}
                        onClick={() => void onRemove(member)}
                      >
                        <CloseOutline
                          color="currentColor"
                          height="14px"
                          width="14px"
                        />
                      </button>
                    ) : null}

                    {!isOwnerRole && !canAdmin && isSelf ? (
                      <button
                        type="button"
                        className="share-panel__text-btn"
                        disabled={Boolean(busyId)}
                        onClick={() => void onLeave()}
                      >
                        {t("common.leave")}
                      </button>
                    ) : null}

                    {!isOwnerRole && !canAdmin && !isSelf ? (
                      <span className="share-panel__pill">
                        {roleLabel(member.role)}
                      </span>
                    ) : null}
                  </div>

                  {!isOwnerRole && canAdmin ? (
                    <SegmentedControl
                      className="share-panel__segment share-panel__segment--member"
                      aria-label={t("share.permissionFor", {
                        name: member.display_name,
                      })}
                      shape="rounded"
                      accent
                      value={member.role as ShareRole}
                      disabled={memberBusy || Boolean(busyId)}
                      onChange={(value) =>
                        void onChangeRole(member, value as ShareRole)
                      }
                      options={roleOptions}
                    />
                  ) : null}
                </li>
              );
            })}
          </ul>
        )}
      </div>

      {createPortal(
        <ToastStack toasts={toasts} onDismiss={dismiss} />,
        document.body
      )}
    </div>
  );
}
