import { FhirError } from './outcome.js';

/**
 * The two JSON forms of a FHIR patch body (https://hl7.org/fhir/R4/http.html#patch):
 * a JSON Patch document (RFC 6902) and a FHIRPath Patch `Parameters` resource.
 */

const fail = (message: string): never => {
  throw new FhirError(400, 'invalid', message);
};

type Step = string | number;

function locate(root: any, steps: Step[], label: string): any {
  let node = root;
  for (const s of steps) {
    node = node?.[s];
    if (node === undefined || node === null) fail(`There is no value at ${label}`);
  }
  return node;
}

function set(root: any, steps: Step[], value: unknown, label: string, mode: 'add' | 'replace'): void {
  const parent = locate(root, steps.slice(0, -1), label);
  const last = steps[steps.length - 1];
  if (typeof parent !== 'object') fail(`Cannot write to ${label}`);
  if (Array.isArray(parent)) {
    const at = last === '-' ? parent.length : Number(last);
    if (!Number.isInteger(at) || at < 0 || at > (mode === 'add' ? parent.length : parent.length - 1)) fail(`There is no value at ${label}`);
    parent.splice(at, mode === 'add' ? 0 : 1, value);
  } else {
    if (mode === 'replace' && parent[last] === undefined) fail(`There is no value at ${label}`);
    parent[last] = value;
  }
}

function remove(root: any, steps: Step[], label: string): any {
  const parent = locate(root, steps.slice(0, -1), label);
  const last = steps[steps.length - 1];
  const gone = parent?.[last];
  if (gone === undefined) fail(`There is no value at ${label}`);
  if (Array.isArray(parent)) parent.splice(Number(last), 1);
  else delete parent[last];
  return gone;
}

const pointer = (p: unknown): Step[] => {
  if (typeof p !== 'string' || !p.startsWith('/')) return fail(`"${p}" is not a JSON Pointer; it must start with "/"`);
  return p.slice(1).split('/').map((s) => s.replace(/~1/g, '/').replace(/~0/g, '~'));
};

const same = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const [x, y] = [Object.keys(a), Object.keys(b)];
  return x.length === y.length && x.every((k) => same((a as any)[k], (b as any)[k]));
};

function jsonPatch(target: any, ops: any[]): void {
  for (const op of ops) {
    const path = op?.path;
    switch (op?.op) {
      case 'add': set(target, pointer(path), op.value, path, 'add'); break;
      case 'replace': set(target, pointer(path), op.value, path, 'replace'); break;
      case 'remove': remove(target, pointer(path), path); break;
      case 'move': set(target, pointer(path), remove(target, pointer(op.from), op.from), path, 'add'); break;
      case 'copy': set(target, pointer(path), structuredClone(locate(target, pointer(op.from), op.from)), path, 'add'); break;
      case 'test':
        if (!same(locate(target, pointer(path), path), op.value)) fail(`JSON Patch test failed at ${path}`);
        break;
      default: fail(`Unknown JSON Patch operation "${op?.op}"`);
    }
  }
}

/** `Patient.name[0].family` → ['name', 0, 'family']. Only plain paths: no functions or filters. */
function fhirPath(type: string, path: unknown): Step[] {
  if (typeof path !== 'string' || !/^[A-Z]\w+(\.\w+(\[\d+\])?)*$/.test(path)) return fail(`This mock reads only plain FHIRPath such as Patient.name[0].family, not "${path}"`);
  const [root, ...rest] = path.split('.');
  if (root !== type) fail(`The path "${path}" does not start at ${type}`);
  return rest.flatMap((seg) => {
    const m = /^(\w+)(?:\[(\d+)\])?$/.exec(seg)!;
    return m[2] === undefined ? [m[1]] : [m[1], Number(m[2])];
  });
}

function fhirPathPatch(target: any, params: any, isList: (name: string) => boolean): void {
  for (const operation of (params.parameter ?? []).filter((p: any) => p.name === 'operation')) {
    const part = (name: string): any => {
      const p = (operation.part ?? []).find((x: any) => x.name === name);
      if (!p) return undefined;
      const key = Object.keys(p).find((k) => k.startsWith('value'));
      // A complex value may be spelled as nested parts.
      return key ? p[key] : p.part && Object.fromEntries(p.part.map((x: any) => [x.name, x[Object.keys(x).find((k) => k.startsWith('value'))!]]));
    };
    const path = part('path');
    const steps = fhirPath(target.resourceType, path);
    switch (part('type')) {
      case 'add': {
        const parent = locate(target, steps, path);
        const name = part('name') ?? fail('A FHIRPath Patch "add" needs a name');
        if (Array.isArray(parent[name])) parent[name].push(part('value'));
        else parent[name] = parent === target && isList(name) ? [part('value')] : part('value');
        break;
      }
      case 'insert': set(target, [...steps, Number(part('index') ?? 0)], part('value'), path, 'add'); break;
      case 'replace': set(target, steps, part('value'), path, 'replace'); break;
      case 'delete': remove(target, steps, path); break;
      case 'move': {
        const list = locate(target, steps, path);
        if (!Array.isArray(list)) fail(`${path} is not a list`);
        const [moved] = list.splice(Number(part('source')), 1);
        list.splice(Number(part('destination')), 0, moved);
        break;
      }
      default: fail(`Unknown FHIRPath Patch type "${part('type')}"`);
    }
  }
}

/** `isList` says whether a top-level element repeats, for adding the first one. */
export function applyPatch<T extends { resourceType: string }>(resource: T, document: unknown, isList: (name: string) => boolean): T {
  const copy = structuredClone(resource);
  if (Array.isArray(document)) jsonPatch(copy, document);
  else if ((document as any)?.resourceType === 'Parameters') fhirPathPatch(copy, document, isList);
  else fail('A patch body is a JSON Patch array (application/json-patch+json) or a FHIRPath Patch Parameters resource (application/fhir+json)');
  return copy;
}
