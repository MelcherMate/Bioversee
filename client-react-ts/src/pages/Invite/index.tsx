import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Link, useNavigate, useParams } from "react-router-dom";
import { notifyDevicesChanged } from "../../lib/onboarding";
import {
  APP_HOME_PATH,
  openSharedDeviceUrl,
  redeemShareLink,
  roleLabel,
  type RedeemResult,
} from "../../lib/sharing";
import type { AppUser } from "../../lib/user";
import "./Invite.css";

type InviteProps = {
  user: AppUser | null;
};

function Invite({ user }: InviteProps) {
  const { t } = useTranslation();
  const { token } = useParams<{ token: string }>();
  const navigate = useNavigate();
  const [status, setStatus] = useState<"idle" | "working" | "done" | "error">(
    "idle"
  );
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<RedeemResult | null>(null);

  useEffect(() => {
    if (!user || !token) return;

    let cancelled = false;
    setStatus("working");
    setError(null);

    redeemShareLink(token)
      .then((redeemed) => {
        if (cancelled) return;
        setResult(redeemed);
        setStatus("done");
        notifyDevicesChanged();
        const joinedImmediately =
          redeemed.status === "joined" || !redeemed.status;
        const nextPath =
          redeemed.plant_id || !redeemed.device_id || !redeemed.type
            ? APP_HOME_PATH
            : openSharedDeviceUrl({
                id: redeemed.device_id,
                type: redeemed.type,
              });
        // Pending invites still need the bell; don't auto-redirect away too fast.
        const delay =
          redeemed.status === "already_member"
            ? 700
            : redeemed.status === "pending"
              ? 1600
              : joinedImmediately
                ? 900
                : 1200;
        window.setTimeout(() => navigate(nextPath, { replace: true }), delay);
      })
      .catch((err) => {
        if (cancelled) return;
        setStatus("error");
        setError(
          err instanceof Error ? err.message : t("invite.failedBody")
        );
      });

    return () => {
      cancelled = true;
    };
  }, [user, token, navigate, t]);

  if (!user) {
    return (
      <div className="invite-page">
        <div className="invite-card">
          <p className="invite-card__eyebrow">{t("invite.title")}</p>
          <h1 className="invite-card__title">{t("invite.signInToContinue")}</h1>
          <p className="invite-card__body">{t("auth.subtitle")}</p>
          <Link
            className="invite-card__cta"
            to={`/login?next=/invite/${token ?? ""}`}
          >
            {t("invite.signIn")}
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="invite-page">
      <div className="invite-card">
        <p className="invite-card__eyebrow">{t("invite.title")}</p>
        {status === "working" && (
          <>
            <h1 className="invite-card__title">{t("invite.opening")}</h1>
            <p className="invite-card__body">{t("invite.workingBody")}</p>
          </>
        )}
        {status === "done" && result?.status === "joined" && (
          <>
            <h1 className="invite-card__title">{t("invite.joined")}</h1>
            <p className="invite-card__body">
              {t("invite.joinedBody", {
                name: result.name,
                role: roleLabel(result.role),
              })}
            </p>
          </>
        )}
        {status === "done" && result?.status === "pending" && (
          <>
            <h1 className="invite-card__title">{t("invite.received")}</h1>
            <p className="invite-card__body">
              {t("invite.acceptedBody", { role: roleLabel(result.role) })}
            </p>
          </>
        )}
        {status === "done" && result?.status === "already_member" && (
          <>
            <h1 className="invite-card__title">{t("invite.alreadyShared")}</h1>
            <p className="invite-card__body">{t("invite.alreadyMemberBody")}</p>
          </>
        )}
        {status === "done" &&
          result &&
          result.status !== "joined" &&
          result.status !== "pending" &&
          result.status !== "already_member" && (
            <>
              <h1 className="invite-card__title">{t("invite.joined")}</h1>
              <p className="invite-card__body">
                {t("invite.joinedBody", {
                  name: result.name,
                  role: roleLabel(result.role),
                })}
              </p>
            </>
          )}
        {status === "error" && (
          <>
            <h1 className="invite-card__title">{t("invite.unavailable")}</h1>
            <p className="invite-card__body">
              {error ?? t("invite.failedBody")}
            </p>
            <Link className="invite-card__cta" to={APP_HOME_PATH}>
              {t("invite.backToApp")}
            </Link>
          </>
        )}
      </div>
    </div>
  );
}

export default Invite;
