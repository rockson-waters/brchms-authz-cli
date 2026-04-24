/**
 * Helpers for assertion-based tests: deep-walk response bodies, extract
 * organization IDs from populated relations, detect leaked fields.
 */

export interface AssertionResult {
  ok: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Recursively walk an object/array and return every value at the given
 * dot-path. Supports array traversal implicitly (applies to each element).
 *
 * Example: pluckPath(entity, 'donation.amount') on a group with populated
 * donations[] returns an array of all donation.amount values.
 */
export function pluckPath(obj: any, dotPath: string): any[] {
  const parts = dotPath.split('.');
  let current: any[] = [obj];
  for (const key of parts) {
    const next: any[] = [];
    for (const v of current) {
      if (v == null) continue;
      if (Array.isArray(v)) {
        for (const item of v) {
          if (item != null && typeof item === 'object' && key in item) next.push((item as any)[key]);
        }
      } else if (typeof v === 'object' && key in v) {
        next.push(v[key]);
      }
    }
    current = next;
  }
  return current;
}

/** True if the path exists anywhere in the response. */
export function pathExists(obj: any, dotPath: string): boolean {
  return pluckPath(obj, dotPath).some((v) => v !== undefined);
}

/**
 * Recursively walk an object and collect every `organization.documentId`
 * (or `organization_id`) value that appears. Used to detect cross-org leaks.
 */
export function collectOrganizationIds(
  obj: any,
  acc: Set<string> = new Set(),
  depth = 0
): Set<string> {
  if (obj == null || depth > 8) return acc;
  if (Array.isArray(obj)) {
    for (const item of obj) collectOrganizationIds(item, acc, depth + 1);
    return acc;
  }
  if (typeof obj !== 'object') return acc;

  // Capture direct org references
  const org = (obj as any).organization;
  if (org && typeof org === 'object') {
    const id = org.documentId || org.id;
    if (id) acc.add(String(id));
  } else if (typeof org === 'string') {
    acc.add(org);
  }
  const orgId = (obj as any).organization_id || (obj as any).organizationId;
  if (orgId) acc.add(String(orgId));

  for (const [k, v] of Object.entries(obj)) {
    if (k === 'organization') continue; // already handled
    collectOrganizationIds(v, acc, depth + 1);
  }
  return acc;
}

export function runAssertions(
  checks: Array<{ name: string; ok: boolean; detail?: string }>
): AssertionResult {
  const errors: string[] = [];
  for (const c of checks) {
    if (!c.ok) errors.push(`${c.name}${c.detail ? ': ' + c.detail : ''}`);
  }
  return { ok: errors.length === 0, errors, warnings: [] };
}
