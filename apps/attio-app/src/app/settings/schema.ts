import { Settings } from "attio";

export default Settings.defineWorkspaceSchema({
  apiBaseUrl: Settings.Schema.string(),
  workspaceApiKey: Settings.Schema.string(),
  activePeriod: Settings.Schema.string(),
});
