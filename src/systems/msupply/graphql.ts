import { parse, GraphQLError, type DocumentNode, type FieldNode, type FragmentDefinitionNode, type OperationDefinitionNode, type SelectionSetNode, type ValueNode } from 'graphql';

/**
 * A small GraphQL executor for the msupply mock: runs the caller's document
 * against plain objects, returning only the fields it selects, as the real
 * server does. There is no schema at runtime, so a selected field is known when
 * the object carries it. Error messages follow Open mSupply's (async-graphql),
 * which also answers HTTP 200 for every one of them.
 *
 * A field value may be a function `(args) => value`, for fields that take
 * arguments or that would otherwise recurse (invoice -> lines -> item ...).
 */
export type Args = Record<string, any>;
export type Root = Record<string, (args: Args) => unknown>;

export interface GraphqlResult {
  data: Record<string, unknown> | null;
  errors?: { message: string; path?: (string | number)[]; locations?: readonly { line: number; column: number }[] }[];
}

/** A request the server refuses outright (`data: null` plus one error). */
export class RequestError extends Error {}

export function execute(body: unknown, roots: { query: Root; mutation: Root }): GraphqlResult {
  const { query, variables, operationName } = (body ?? {}) as { query?: unknown; variables?: Args | null; operationName?: string | null };
  try {
    if (typeof query !== 'string') throw new RequestError('missing field `query`');
    const doc = parse(query);
    const op = pickOperation(doc, operationName);
    if (op.operation === 'subscription') throw new RequestError('Subscriptions are not supported on this transport.');
    return { data: runRoot(doc, op, variables ?? {}, op.operation === 'mutation' ? roots.mutation : roots.query) };
  } catch (err) {
    if (err instanceof GraphQLError) return { data: null, errors: [{ message: err.message, locations: err.locations }] };
    if (err instanceof RequestError) return { data: null, errors: [{ message: err.message }] };
    throw err;
  }
}

function pickOperation(doc: DocumentNode, name?: string | null): OperationDefinitionNode {
  const ops = doc.definitions.filter((d): d is OperationDefinitionNode => d.kind === 'OperationDefinition');
  if (name) {
    const op = ops.find((o) => o.name?.value === name);
    if (!op) throw new RequestError(`Unknown operation named "${name}"`);
    return op;
  }
  if (ops.length !== 1) throw new RequestError('Operation name required in request.');
  return ops[0];
}

function runRoot(doc: DocumentNode, op: OperationDefinitionNode, given: Args, root: Root): Record<string, unknown> {
  const vars: Args = {};
  for (const def of op.variableDefinitions ?? []) {
    const name = def.variable.name.value;
    if (given[name] !== undefined) vars[name] = given[name];
    else if (def.defaultValue) vars[name] = valueOf(def.defaultValue, {});
    if (vars[name] == null && def.type.kind === 'NonNullType') throw new RequestError(`Variable $${name} is not defined.`);
  }
  const fragments = new Map(
    doc.definitions.filter((d): d is FragmentDefinitionNode => d.kind === 'FragmentDefinition').map((f) => [f.name.value, f])
  );
  const rootType = op.operation === 'mutation' ? 'Mutations' : 'Queries';
  return project({ __typename: rootType, ...root }, op.selectionSet, { vars, fragments }) as Record<string, unknown>;
}

interface Scope {
  vars: Args;
  fragments: Map<string, FragmentDefinitionNode>;
}

function project(value: unknown, set: SelectionSetNode | undefined, scope: Scope): unknown {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return value.map((v) => project(v, set, scope));
  if (!set) return value;
  const out: Record<string, unknown> = {};
  collect(value as Record<string, unknown>, set, scope, out);
  return out;
}

function collect(obj: Record<string, unknown>, set: SelectionSetNode, scope: Scope, out: Record<string, unknown>): void {
  const type = String(obj.__typename ?? 'Object');
  for (const sel of set.selections) {
    if (!included(sel, scope.vars)) continue;
    if (sel.kind === 'Field') {
      const value = resolve(obj, type, sel, scope);
      const key = sel.alias?.value ?? sel.name.value;
      const prior = out[key];
      out[key] = prior && value && typeof prior === 'object' && !Array.isArray(prior) ? { ...prior, ...(value as object) } : value;
      continue;
    }
    const fragment = sel.kind === 'FragmentSpread' ? scope.fragments.get(sel.name.value) : sel;
    if (!fragment) throw new RequestError(`Unknown fragment: "${(sel as { name: { value: string } }).name.value}"`);
    const on = fragment.typeCondition?.name.value;
    // An interface condition matches every type here: only error types have one.
    if (!on || on === type || /Interface$/.test(on)) collect(obj, fragment.selectionSet, scope, out);
  }
}

function resolve(obj: Record<string, unknown>, type: string, field: FieldNode, scope: Scope): unknown {
  const name = field.name.value;
  if (!Object.hasOwn(obj, name)) {
    throw new GraphQLError(`Unknown field "${name}" on type "${type}".`, { nodes: field });
  }
  const args: Args = Object.fromEntries((field.arguments ?? []).map((a) => [a.name.value, valueOf(a.value, scope.vars)]));
  const raw = obj[name];
  return project(typeof raw === 'function' ? raw(args) : raw, field.selectionSet, scope);
}

function included(sel: { directives?: readonly { name: { value: string }; arguments?: readonly { value: ValueNode }[] }[] }, vars: Args): boolean {
  for (const d of sel.directives ?? []) {
    const on = d.arguments?.[0] ? valueOf(d.arguments[0].value, vars) : undefined;
    if (d.name.value === 'skip' && on === true) return false;
    if (d.name.value === 'include' && on === false) return false;
  }
  return true;
}

function valueOf(node: ValueNode, vars: Args): any {
  switch (node.kind) {
    case 'Variable':
      return vars[node.name.value];
    case 'NullValue':
      return null;
    case 'IntValue':
    case 'FloatValue':
      return Number(node.value);
    case 'ListValue':
      return node.values.map((v) => valueOf(v, vars));
    case 'ObjectValue':
      return Object.fromEntries(node.fields.map((f) => [f.name.value, valueOf(f.value, vars)]).filter(([, v]) => v !== undefined));
    case 'StringValue':
    case 'BooleanValue':
    case 'EnumValue':
      return node.value;
  }
}
