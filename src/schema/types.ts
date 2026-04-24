/**
 * Types mirroring brchms-backend/gen-files/generated/entity-schema.json
 * and route-schema.json.
 */

export interface FieldDef {
  type: string;
  exposed?: boolean;
  readable?: boolean;
  writable?: boolean;
  required?: boolean;
  unique?: boolean;
  /** Present when `type` starts with "relation:". */
  relation?: string;
  target?: string;
  /** Enumeration values when applicable. */
  enum?: string[];
}

export interface EntityDef {
  displayName?: string;
  singularName?: string;
  pluralName?: string;
  kind?: 'collectionType' | 'singleType';
  fields: Record<string, FieldDef>;
}

export interface EntitySchema {
  entities: Record<string, EntityDef>;
  generatedAt?: string;
  version?: string;
  totalEntities?: number;
  totalFields?: number;
}

export interface RouteDef {
  method: string;
  path: string;
  handler?: string;
  controller?: string;
  action?: string;
  policies?: string[];
  sourceFile?: string;
}

export interface RouteSchema {
  routes: RouteDef[];
}
