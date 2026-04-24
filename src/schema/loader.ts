/**
 * Loads and caches the backend's generated entity + route schemas so that the
 * REPL can offer entity/field/action completions and the `hint` command.
 *
 * Resolution order:
 *   1. In-memory cache.
 *   2. File at `$BRCHMS_BACKEND_PATH/gen-files/generated/<name>.json` if the
 *      env var is set.
 *   3. File resolved relative to this CLI's install dir, assuming the standard
 *      monorepo layout (<repo>/brchms-backend/gen-files/generated/).
 *   4. Empty schema (completer gracefully degrades).
 */

import * as fs from 'fs';
import * as path from 'path';
import { EntitySchema, RouteSchema, EntityDef } from './types';

const EMPTY_ENTITY_SCHEMA: EntitySchema = { entities: {} };
const EMPTY_ROUTE_SCHEMA: RouteSchema = { routes: [] };

let entitySchemaCache: EntitySchema | null = null;
let routeSchemaCache: RouteSchema | null = null;

function candidatePaths(filename: string): string[] {
  const out: string[] = [];
  const envRoot = process.env.BRCHMS_BACKEND_PATH;
  if (envRoot) {
    out.push(path.join(envRoot, 'gen-files', 'generated', filename));
  }
  // __dirname at runtime is typically dist/schema/ or src/schema/
  // Walk upwards to find a sibling `brchms-backend` folder.
  let cur = __dirname;
  for (let i = 0; i < 6; i++) {
    cur = path.dirname(cur);
    out.push(path.join(cur, 'brchms-backend', 'gen-files', 'generated', filename));
  }
  return out;
}

function readJsonSafe<T>(filePath: string): T | null {
  try {
    if (!fs.existsSync(filePath)) return null;
    return JSON.parse(fs.readFileSync(filePath, 'utf8')) as T;
  } catch {
    return null;
  }
}

export function getEntitySchema(): EntitySchema {
  if (entitySchemaCache) return entitySchemaCache;
  for (const p of candidatePaths('entity-schema.json')) {
    const data = readJsonSafe<EntitySchema>(p);
    if (data && data.entities) {
      entitySchemaCache = data;
      return data;
    }
  }
  entitySchemaCache = EMPTY_ENTITY_SCHEMA;
  return entitySchemaCache;
}

export function getRouteSchema(): RouteSchema {
  if (routeSchemaCache) return routeSchemaCache;
  for (const p of candidatePaths('route-schema.json')) {
    const data = readJsonSafe<RouteSchema>(p);
    if (data && Array.isArray(data.routes)) {
      routeSchemaCache = data;
      return data;
    }
  }
  routeSchemaCache = EMPTY_ROUTE_SCHEMA;
  return routeSchemaCache;
}

/** All entity UIDs (e.g. "api::person.person"). */
export function getEntityUids(): string[] {
  return Object.keys(getEntitySchema().entities).sort();
}

export function getEntity(uid: string): EntityDef | undefined {
  return getEntitySchema().entities[uid];
}

/** Field names defined on an entity (empty array if unknown). */
export function getEntityFields(uid: string): string[] {
  const e = getEntity(uid);
  return e ? Object.keys(e.fields).sort() : [];
}

/** HTTP actions (find/findOne/create/update/delete/...) associated with an entity. */
export function getActionsForEntity(uid: string): string[] {
  // entity-schema has no action list; cross-reference route-schema by matching
  // the singular/plural name to the path segment.
  const e = getEntity(uid);
  if (!e) return [];
  const needle = (e.pluralName || e.singularName || '').toLowerCase();
  if (!needle) return [];
  const routes = getRouteSchema().routes;
  const actions = new Set<string>();
  for (const r of routes) {
    if (!r.action) continue;
    if (r.path.toLowerCase().includes(`/${needle}`)) actions.add(r.action);
  }
  return Array.from(actions).sort();
}
