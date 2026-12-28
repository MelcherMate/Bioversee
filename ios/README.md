# Bioversee iOS

Native SwiftUI companion app (not a website wrapper). Same Supabase backend as the web app.

## Google sign-in → return to the app

Add **both** of these under Supabase → Authentication → URL Configuration → **Additional Redirect URLs**:

```text
com.bioversee.app://login-callback
https://bioversee.com/ios-auth
```

Deploy the web app so `/ios-auth` exists (bridge page). Flow:

1. App starts Google OAuth  
2. If the custom scheme is allowlisted, the auth sheet returns straight into the app  
3. Otherwise Safari finishes on `https://bioversee.com/ios-auth`, which immediately deep-links to `com.bioversee.app://login-callback…`

## Stay signed in / appearance

iOS stores sessions in the **Keychain** (no 7-day logout). UI accent color always syncs from the website’s `user_settings` (not editable in the app). Under **Account → App icon**, pick Green / Yellow / Red / Blue for the home-screen icon (local only; iOS shows a system confirmation when it changes).

## Multi-account (Gmail-style)

Account → **Add account** keeps every session in the Keychain. You can switch the active account for devices/controls; **Inbox** merges notifications from all signed-in accounts.

There is **no 7-day logout** on iOS — sessions stay until you log out that account.

## Push notifications

**Requires a paid Apple Developer Program team.** Free personal teams cannot use the Push Notifications capability / `aps-environment` entitlement — Xcode will fail signing if it’s enabled.

Until you enroll, the app uses **inbox polling (15s) + local banners**. That works on a personal team.

When enrolled:

1. Run `supabase/schema.sql` in the Supabase SQL Editor (or `supabase/changes/push_tokens.sql` on an older project; safe to leave if already run).
2. In Apple Developer → Keys → create an **APNs** key (`.p8`). Note Key ID + Team ID.
3. In `ios/Bioversee/Bioversee.entitlements` add:
   ```xml
   <key>aps-environment</key>
   <string>development</string>
   ```
   And in Xcode → Signing & Capabilities → **+ Capability → Push Notifications**.
   Uncomment `registerForRemoteNotifications()` in `PushNotificationManager`.
4. Deploy the edge function and set secrets:

```bash
supabase functions deploy push-notify --no-verify-jwt
supabase secrets set APNS_KEY_ID=... APNS_TEAM_ID=... APNS_BUNDLE_ID=com.bioversee.app APNS_PRODUCTION=false APNS_P8="-----BEGIN PRIVATE KEY-----\n...\n-----END PRIVATE KEY-----"
```

5. Supabase Dashboard → Database → Webhooks → create webhook on `public.notifications` **INSERT** → HTTPS → your `push-notify` function URL.

Until the webhook is live, the app still polls every 2s and shows local banners for new unread items across all accounts. Run `supabase/schema.sql` (or `supabase/changes/notifications_realtime.sql` on an older project) so web + iOS also get live inbox updates via Realtime.

## Field-Operator UX (Live Activities, QR Tags & Blueprint Mini-Map)

- **Live Activities & Lock Screen Widgets (`BioverseeWidgets`)**: Pin any active bioreactor or PMR batch to the Lock Screen & Dynamic Island (via the pin button in `DeviceControlsView` or leading swipe on a unit card) to monitor live **Temp**, **pH**, **Level / TMP**, active outputs, and **Alarm** status. Both `Bioversee` and `BioverseeWidgets` keep empty entitlements so Personal Team signing works out of the box.
- **QR Code Physical Tagging & Native I/O Loop Check**: Print physical vessel & PLC cabinet QR stickers from the web dashboard (alongside the PDF assembly manual, PLC cards, or Device Settings). Scanning with the in-app QR scanner (`qrcode.viewfinder`) or the native iPhone Camera (`/qr` bridge → `com.bioversee.app://open?device=<uuid>&target=controls|loopcheck`) jumps straight to live **Unit Controls** or **I/O Loop Check** (including 5-second output pulse tests).
- **Read-Only Plant Blueprint Mini-Map**: Switch between **Units** and **Blueprint** (or expand full-screen on iPhone/iPad) to inspect inline valve `%` alignments, pump/compressor states, reactor fill levels, and animated directional pipe flows across process, air, jacket, and dosing lines.
  - The phone layout is its own, not the website's: one band per reactor, stacked top to bottom in website reading order. A reactor's own units sit in fixed places (feed on the inlet side, air on the left, dosing above, heat exchanger centered below with OUT left / IN right, drains under the outlet); units shared by several reactors run in a riser column beside the bands. See `arrangeReactorBands` in `Services/BlueprintGraphService.swift`.
  - Simulator check without signing in (Debug builds only): `xcrun simctl launch --terminate-running-process booted com.bioversee.app -BVBlueprintDemo YES`. Add `-BVBlueprintDemoFull YES` to open the full-screen map, or `-BVBlueprintDemoVariant one` / `three` for a one- or three-reactor plant.
  - `-BVBlueprintDemoVariant test` loads TEST PLANT 1, the plant on the web landing page; `-BVBlueprintDemoTab inbox` / `account` and `-BVBlueprintDemoSurface units` choose the first screen. The demo also fills the inbox (an alarm and an invite) and Account. The landing page's phone (`client-react-ts/src/components/AppPhonePreview/screens/`) is these four screens on an iPhone 17 Pro with `xcrun simctl status_bar booted override --time 9:41`, saved as 804 × 1748 WebP.

## Open / run

```bash
cd ios
xcodegen generate   # if you changed project.yml
open Bioversee.xcodeproj
```

Signing & Capabilities → your Team → run on iPhone.
