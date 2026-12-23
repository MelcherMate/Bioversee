// Supabase Edge Function: pi-install
// Deploy: supabase functions deploy pi-install --no-verify-jwt
// Auth: X-Install-Token: bvinst_...  (one-time token from the website PLC wizard)
//
// The token names the unit the PLC connects to; the Pi can't pick another one.
// Actions (see handler.ts):
//   { "action": "list" } → the unit, its plant and the wizard's controller settings
//   { "action": "pair", "label"?: "hostname" } → device key (bvpi_...) for the unit
//
// Secrets: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (auto-injected)
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import { handleInstall, type InstallDb } from "./handler.ts";

Deno.serve((req) => {
  const supabase = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  );
  return handleInstall(req, supabase as unknown as InstallDb);
});
