/**
 * Which roles may open the pages that are not for everyone. The sidebar hides
 * the links with this list and the app layout sends anyone else to the
 * dashboard, so a typed address never lands on a page that only shows an error.
 * Keep in sync with the API guards (the server is what actually enforces it).
 */
export const PAGE_ROLES: Record<string, string[]> = {
  "/audits": ["ADMIN", "ASSET_MANAGER", "DEPARTMENT_HEAD"],
  "/reports": ["ADMIN", "ASSET_MANAGER"],
  "/org-setup": ["ADMIN"],
};

/** True when `role` may open `pathname` (a page and anything beneath it, e.g. /audits/12). */
export function canOpenPage(pathname: string, role: string): boolean {
  const base = Object.keys(PAGE_ROLES).find((p) => pathname === p || pathname.startsWith(`${p}/`));
  return !base || PAGE_ROLES[base].includes(role);
}
