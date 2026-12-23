export const WORKSPACE_NAME_KEY = "asgard.workspaceName";
export const WORKSPACE_NAME_EVENT = "asgard:workspace-name";

export function getWorkspaceName(): string {
  if (typeof window === "undefined") return "";
  return window.localStorage.getItem(WORKSPACE_NAME_KEY)?.trim() || "";
}

export function setWorkspaceName(name: string): void {
  const trimmed = name.trim();
  if (!trimmed || trimmed.length > 80) throw new Error("Enter a workspace name of up to 80 characters.");
  window.localStorage.setItem(WORKSPACE_NAME_KEY, trimmed);
  window.dispatchEvent(new Event(WORKSPACE_NAME_EVENT));
}
