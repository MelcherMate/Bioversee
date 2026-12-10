// Temporary visual harness: mounts the real BlueprintView against the mock in
// __layer-harness.html. Delete after use.
import ReactDOM from "react-dom/client";
import "./i18n";
import "./index.css";
import { applyAppearance, loadAppearance } from "./lib/appearance";
import { AppearanceProvider } from "./lib/AppearanceProvider";
import { supabase } from "./lib/supabase";
import type { AppUser } from "./lib/user";
import "./pages/ControlPanel/ControlPanel.css";
import BlueprintView from "./pages/ControlPanel/blueprint/BlueprintView";

const params = new URLSearchParams(location.search);
const editing = params.get("edit") !== "0";

const fakeUser = {
  id: "u1",
  email: "harness@example.com",
  user_metadata: {},
  app_metadata: {},
  aud: "authenticated",
  created_at: "2026-01-01T00:00:00.000Z",
};
const session = {
  access_token: "harness",
  refresh_token: "harness",
  token_type: "bearer",
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: fakeUser,
};
const auth = supabase.auth as unknown as Record<string, unknown>;
auth.getUser = async () => ({ data: { user: fakeUser }, error: null });
auth.getSession = async () => ({ data: { session }, error: null });

const dummyChannel: Record<string, unknown> = {
  on: () => dummyChannel,
  subscribe: () => dummyChannel,
  send: async () => "ok",
  unsubscribe: async () => "ok",
  track: async () => "ok",
  untrack: async () => "ok",
  presenceState: () => ({}),
};
const client = supabase as unknown as Record<string, unknown>;
client.channel = () => dummyChannel;
client.removeChannel = async () => "ok";
client.removeAllChannels = async () => [];

applyAppearance(loadAppearance());

const user: AppUser = {
  id: "u1",
  email: "harness@example.com",
  displayName: "Harness",
  username: null,
  givenName: "Harness",
  familyName: "",
  avatarUrl: null,
};

ReactDOM.createRoot(document.getElementById("root")!).render(
  <AppearanceProvider>
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <div className="cp-main__views">
        <div className="cp-main__body is-active">
          <BlueprintView plantId="p1" user={user} editing={editing} />
        </div>
      </div>
    </div>
  </AppearanceProvider>
);
