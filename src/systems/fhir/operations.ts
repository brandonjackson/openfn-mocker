import { randomUUID } from 'node:crypto';
import { FhirError } from './outcome.js';
import { COMPARTMENTS } from './r4.js';
import { badValues, elementsOf, unknownElements, type Issue, type Repository } from './repository.js';
import type { Bundles } from './bundle.js';
import { isResourceType, searchParamsOf, valuesAt, type Params, type Resource } from './search.js';

/**
 * The `$` operations (https://hl7.org/fhir/R4/operationslist.html) a workflow is
 * likely to call. Inputs arrive as query parameters, as a `Parameters` resource,
 * or as the one resource the operation takes; `Input` reads all three alike.
 */

export interface Call {
  /** undefined for an operation on the whole server. */
  type?: string;
  id?: string;
  query: Params;
  body: any;
  /** Path after the base, for links. */
  path: string;
}

type Result = Record<string, any>;
type Handler = (call: Call, input: Input) => Result;

export class Input {
  constructor(private readonly call: Call) {}

  /** Every value given for `name`. */
  all(name: string): any[] {
    const fromQuery = ([] as unknown[]).concat(this.call.query[name] ?? []);
    const fromBody = this.isParameters ? (this.call.body.parameter ?? []).filter((p: any) => p.name === name).map((p: any) => p.resource ?? p[Object.keys(p).find((k) => k.startsWith('value')) ?? '']) : [];
    return [...fromQuery, ...fromBody].filter((v) => v !== undefined);
  }

  get(name: string): any {
    return this.all(name)[0];
  }

  text(name: string): string | undefined {
    const v = this.get(name);
    return v === undefined ? undefined : String(v);
  }

  need(name: string): string {
    return this.text(name) ?? missing(name);
  }

  /** The operation's resource: the `name` parameter, or the body itself. */
  resource(name: string): any {
    return this.get(name) ?? (this.call.body?.resourceType && !this.isParameters ? this.call.body : undefined);
  }

  private get isParameters(): boolean {
    return this.call.body?.resourceType === 'Parameters';
  }
}

const missing = (name: string): never => {
  throw new FhirError(400, 'required', `Input parameter "${name}" is required`);
};

/** A Parameters resource from name/value[x] pairs; undefined values are left out. */
function parameters(values: Array<[string, string, unknown]>): Result {
  return { resourceType: 'Parameters', parameter: values.filter(([, , v]) => v !== undefined).map(([name, kind, v]) => (kind === 'part' ? { name, part: v } : { name, [kind]: v })) };
}

const today = (): string => new Date().toISOString().slice(0, 10);

export function operations(repo: Repository, bundles: Bundles): Record<string, Handler> {
  const { search } = repo;

  /** A resource given by id in the path, or by canonical `url`. */
  const definition = (call: Call, input: Input, type: string, urlParam = 'url'): Resource => {
    if (call.id) return repo.read(type, call.id);
    const url = input.text(urlParam) ?? missing(urlParam);
    const found = search.all(type).find((r) => r.url === url.split('|')[0]);
    if (!found) throw new FhirError(404, 'not-found', `Unable to find ${type} with URL "${url}"`);
    return found;
  };

  /** `$everything`: the focus, its compartment, and what those refer to. */
  const everything = (call: Call, input: Input, compartment: string, focuses: Resource[]): Result => {
    const types = input.all('_type').flatMap((t) => String(t).split(','));
    const since = input.text('_since');
    const [start, end] = [input.text('start'), input.text('end')];
    const members = Object.keys(COMPARTMENTS[compartment]).flatMap((t) => search.all(t)).filter((r) => focuses.some((f) => search.inCompartment(r, compartment, f.id)));
    const cared = members.filter((r) => !(start || end) || !searchParamsOf(r.resourceType).has('date') || careDate(r, start, end));
    const all = [...new Set([...focuses, ...cared])];
    all.push(...search.references(all));
    const kept = all.filter((r) => (!types.length || types.includes(r.resourceType)) && (!since || Date.parse(r.meta?.lastUpdated) >= Date.parse(since)));
    const page: Params = { ...call.query };
    for (const k of ['_count', '_offset']) if (input.text(k) !== undefined) page[k] = input.text(k);
    // The whole record comes back unless the client asks for pages.
    page._count ??= String(Math.max(kept.length, 1));
    return bundles.searchset(kept, page, call.path);
  };
  const careDate = (r: Resource, start?: string, end?: string): boolean => {
    const date = [start && `ge${start}`, end && `le${end}`].filter(Boolean);
    return search.find(r.resourceType, { _id: r.id, date }).length > 0;
  };

  const concepts = (nodes: any[] = []): any[] => nodes.flatMap((c) => [c, ...concepts(c.concept)]);

  /** The codes of a ValueSet: listed ones, or a whole CodeSystem this server has. */
  const expand = (vs: Resource): Array<{ system: string; code: string; display?: string }> => {
    const of = (set: any): any[] => {
      if (set.concept) return set.concept.map((c: any) => ({ system: set.system, code: c.code, ...(c.display ? { display: c.display } : {}) }));
      const cs = search.all('CodeSystem').find((r) => r.url === set.system);
      if (!cs) throw new FhirError(404, 'not-found', `Unable to expand ValueSet: this server does not have CodeSystem "${set.system}"`);
      return concepts(cs.concept).map((c) => ({ system: set.system, code: c.code, display: c.display }));
    };
    const out = (vs.compose?.include ?? []).flatMap(of);
    const cut = (vs.compose?.exclude ?? []).flatMap(of);
    return out.filter((c: any) => !cut.some((x: any) => x.system === c.system && x.code === c.code));
  };

  const codeOf = (input: Input): { system?: string; code: string; display?: string } => {
    const coding = input.get('coding') ?? input.get('codeableConcept')?.coding?.[0];
    return coding ?? { system: input.text('system'), code: input.need('code'), display: input.text('display') };
  };

  const validated = (found: any, asked: { code: string; display?: string }, where: string): Result => {
    const wrong = found && asked.display && found.display && found.display.toLowerCase() !== asked.display.toLowerCase();
    return parameters([
      ['result', 'valueBoolean', !!found && !wrong],
      ['message', 'valueString', !found ? `Unknown code '${asked.code}' for ${where}` : wrong ? `The display "${asked.display}" is not valid for '${asked.code}'; expected "${found.display}"` : undefined],
      ['display', 'valueString', found?.display],
    ]);
  };

  /** Pay every item in full: a mock has no benefit rules. */
  const adjudicate = (claim: Resource): Result => {
    const items = (claim.item ?? []).filter((i: any) => i.net);
    const total = claim.total ?? (items.length ? { value: items.reduce((n: number, i: any) => n + i.net.value, 0), currency: items[0].net.currency } : undefined);
    const category = (code: string): any => ({ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/adjudication', code }] });
    return {
      resourceType: 'ClaimResponse',
      status: 'active',
      type: claim.type,
      use: claim.use,
      patient: claim.patient,
      created: today(),
      insurer: claim.insurer ?? { display: 'Mock National Health Insurance' },
      request: { reference: `Claim/${claim.id}` },
      outcome: 'complete',
      disposition: 'Claim settled as per contract.',
      ...(items.length ? { item: items.map((i: any) => ({ itemSequence: i.sequence, adjudication: [{ category: category('benefit'), amount: i.net }] })) } : {}),
      ...(total ? { total: [{ category: category('submitted'), amount: total }, { category: category('benefit'), amount: total }], payment: { type: { coding: [{ system: 'http://terminology.hl7.org/CodeSystem/ex-paymenttype', code: 'complete' }] }, amount: total } } : {}),
    };
  };

  /** `$submit`: store the request (one, or a Bundle of them) and answer with the response resource. */
  const submit = (type: string, respond: (request: Resource) => Result): Handler => (_call, input) => {
    const given = input.resource('resource') ?? missing('resource');
    const answer = (request: any): Resource => {
      const issues = check({ ...request });
      const [error] = issues.filter((i) => i.severity === 'error');
      if (error) throw new FhirError(400, error.code, error.diagnostics);
      const saved = repo.create(type, request).resource;
      const response = respond(saved);
      return repo.create(response.resourceType, response).resource;
    };
    if (given.resourceType === type) return answer(given);
    if (given.resourceType !== 'Bundle') throw new FhirError(400, 'invalid', `Expected a ${type} or a Bundle but found "${given.resourceType}"`);
    const requests = (given.entry ?? []).map((e: any) => e.resource).filter((r: any) => r?.resourceType === type);
    if (!requests.length) throw new FhirError(400, 'invalid', `The Bundle holds no ${type}`);
    const answers = repo.atomically(() => requests.map(answer) as Resource[]);
    return { resourceType: 'Bundle', id: randomUUID(), type: 'collection', entry: answers.map((r) => ({ fullUrl: bundles.fullUrl(r), resource: r })) };
  };

  const check = (res: any): Issue[] => {
    const issues = badValues(res);
    const path = (name: string): string[] => [`${res.resourceType}.${name}`];
    for (const name of unknownElements(res)) issues.push({ severity: 'error', code: 'structure', diagnostics: `Unrecognized property '${name}'`, expression: [res.resourceType] });
    for (const def of elementsOf(res.resourceType)) {
      const has = Object.keys(res).some((k) => k === def.name || k === `_${def.name}` || (def.choice && k.startsWith(def.name)));
      if (def.required && !has) issues.push({ severity: 'error', code: 'required', diagnostics: `${res.resourceType}.${def.name}${def.choice ? '[x]' : ''}: minimum required = 1, but only found 0`, expression: path(def.name) });
      if (!def.choice && res[def.name] !== undefined && Array.isArray(res[def.name]) !== def.list) {
        issues.push({ severity: 'error', code: 'structure', diagnostics: `The property ${def.name} must be ${def.list ? 'an Array, not a single value' : 'a single value, not an Array'}`, expression: path(def.name) });
      }
    }
    return issues;
  };

  const meta = (value: Record<string, any>): Result => parameters([['return', 'valueMeta', value]]);
  const union = (all: any[], key: (x: any) => string): any[] => [...new Map(all.map((x) => [key(x), x])).values()];
  const codingKey = (c: any): string => `${c.system}|${c.code}`;
  const target = (call: Call): Resource => repo.read(call.type!, call.id!);
  const changeMeta = (change: (list: any[], given: any[], key: (x: any) => string) => any[]): Handler => (call, input) => {
    const res = target(call);
    const given = input.get('meta') ?? missing('meta');
    const next: Record<string, any> = { ...res.meta };
    for (const [name, key] of [['profile', String], ['tag', codingKey], ['security', codingKey]] as Array<[string, (x: any) => string]>) {
      const value = change(res.meta?.[name] ?? [], given[name] ?? [], key);
      if (value.length) next[name] = value;
      else delete next[name];
    }
    return meta(repo.setMeta(res, next).meta);
  };

  return {
    'Patient/$everything': (call, input) => everything(call, input, 'Patient', call.id ? [target(call)] : search.all('Patient')),
    'Encounter/$everything': (call, input) => {
      const encounter = target(call);
      return everything(call, input, 'Encounter', [encounter]);
    },
    'Group/$everything': (call, input) => {
      const members = (target(call).member ?? []).map((m: any) => search.resolve(m.entity)).filter((r: any) => r?.resourceType === 'Patient');
      return everything(call, input, 'Patient', members);
    },

    '$validate': (call, input) => {
      const given = input.resource('resource') ?? (call.id ? target(call) : missing('resource'));
      if (!isResourceType(given.resourceType)) throw new FhirError(400, 'invalid', `Unknown resource type '${given.resourceType}'`);
      const issues = given.resourceType === call.type ? check(given) : [{ severity: 'error', code: 'invalid', diagnostics: `Incorrect resource type found, expected "${call.type}" but found "${given.resourceType}"` }];
      return { resourceType: 'OperationOutcome', issue: issues.length ? issues : [{ severity: 'information', code: 'informational', diagnostics: 'No issues detected during validation' }] };
    },

    '$meta': (call) => {
      const all = call.id ? [target(call)] : (call.type ? [call.type] : Object.keys(COMPARTMENTS.Patient)).flatMap((t) => search.all(t));
      if (call.id) return meta(all[0].meta);
      const value: Record<string, any> = {
        profile: union(all.flatMap((r) => r.meta?.profile ?? []), String),
        tag: union(all.flatMap((r) => r.meta?.tag ?? []), codingKey),
        security: union(all.flatMap((r) => r.meta?.security ?? []), codingKey),
      };
      return meta(Object.fromEntries(Object.entries(value).filter(([, v]) => v.length)));
    },
    '$meta-add': changeMeta((had, given, key) => union([...had, ...given], key)),
    '$meta-delete': changeMeta((had, given, key) => had.filter((x) => !given.some((g) => key(g) === key(x)))),

    'Observation/$lastn': (call, input) => {
      const max = Number(input.text('max') ?? 1);
      const { max: _max, ...params } = call.query;
      const taken = new Map<string, number>();
      const latest = search.find('Observation', { ...params, _sort: '-date' }).filter((o) => {
        const key = o.code?.coding?.[0] ? codingKey(o.code.coding[0]) : o.code?.text;
        taken.set(key, (taken.get(key) ?? 0) + 1);
        return taken.get(key)! <= max;
      });
      return bundles.searchset(latest, call.query, call.path);
    },

    'Patient/$match': (call, input) => {
      const given = input.resource('resource') ?? missing('resource');
      const strict = String(input.get('onlyCertainMatches')) === 'true';
      const words = (p: any): string[] => (p.name ?? []).flatMap((n: any) => [n.family, ...(n.given ?? [])]).filter(Boolean).map((s: string) => s.toLowerCase());
      const scores = new Map<Resource, Record<string, any>>();
      for (const p of search.all('Patient')) {
        const sameId = (given.identifier ?? []).some((i: any) => (p.identifier ?? []).some((j: any) => i.value === j.value && i.system === j.system));
        const wanted = words(given);
        const shared = wanted.filter((w) => words(p).includes(w)).length;
        let score = sameId ? 1 : (wanted.length ? 0.6 * (shared / wanted.length) : 0) + (given.birthDate && given.birthDate === p.birthDate ? 0.3 : 0) + (given.gender && given.gender === p.gender ? 0.05 : 0);
        score = Math.round(score * 100) / 100;
        const grade = score >= 0.95 ? 'certain' : score >= 0.8 ? 'probable' : score >= 0.5 ? 'possible' : 'certainly-not';
        if (grade === 'certainly-not' || (strict && grade !== 'certain')) continue;
        scores.set(p, { extension: [{ url: 'http://hl7.org/fhir/StructureDefinition/match-grade', valueCode: grade }], score });
      }
      const ranked = [...scores.keys()].sort((a, b) => scores.get(b)!.score - scores.get(a)!.score);
      return bundles.searchset(ranked.slice(0, Number(input.text('count') ?? ranked.length)), {}, call.path, scores);
    },

    'Claim/$submit': submit('Claim', adjudicate),
    'CoverageEligibilityRequest/$submit': submit('CoverageEligibilityRequest', (request) => ({
      resourceType: 'CoverageEligibilityResponse',
      status: 'active',
      purpose: request.purpose,
      patient: request.patient,
      created: today(),
      request: { reference: `CoverageEligibilityRequest/${request.id}` },
      outcome: 'complete',
      disposition: 'Policy is currently in effect.',
      insurer: request.insurer,
      ...(request.insurance ? { insurance: request.insurance.map((i: any) => ({ coverage: i.coverage, inforce: search.resolve(i.coverage)?.status === 'active' })) } : {}),
    })),

    'Composition/$document': (call, input) => {
      const composition = call.id ? target(call) : repo.read('Composition', input.need('id').replace(/^.*Composition\//, ''));
      const cited = [composition, ...search.references([composition])];
      const entries = (composition.section ?? []).flatMap((s: any) => s.entry ?? []).map((ref: any) => search.resolve(ref)).filter(Boolean);
      const document = {
        resourceType: 'Bundle',
        id: randomUUID(),
        identifier: { system: 'urn:ietf:rfc:3986', value: `urn:uuid:${randomUUID()}` },
        type: 'document',
        timestamp: new Date().toISOString(),
        entry: [...new Set([...cited, ...entries])].map((r) => ({ fullUrl: bundles.fullUrl(r), resource: r })),
      };
      return String(input.get('persist')) === 'true' ? repo.create('Bundle', document).resource : document;
    },

    'ValueSet/$expand': (call, input) => {
      const vs = input.get('valueSet') ?? definition(call, input, 'ValueSet');
      const filter = input.text('filter')?.toLowerCase();
      const all = expand(vs).filter((c) => !filter || (c.display ?? c.code).toLowerCase().includes(filter));
      const offset = Number(input.text('offset') ?? 0);
      const contains = all.slice(offset, offset + Number(input.text('count') ?? all.length));
      return { ...vs, expansion: { identifier: `urn:uuid:${randomUUID()}`, timestamp: new Date().toISOString(), total: all.length, offset, ...(contains.length ? { contains } : {}) } };
    },
    'ValueSet/$validate-code': (call, input) => {
      const vs = input.get('valueSet') ?? definition(call, input, 'ValueSet');
      const asked = codeOf(input);
      return validated(expand(vs).find((c) => c.code === asked.code && (!asked.system || c.system === asked.system)), asked, `in-memory expansion of ValueSet '${vs.url}'`);
    },
    'CodeSystem/$lookup': (_call, input) => {
      const asked = codeOf(input);
      const cs = search.all('CodeSystem').find((r) => r.url === asked.system);
      const found = concepts(cs?.concept).find((c) => c.code === asked.code);
      if (!cs || !found) throw new FhirError(404, 'not-found', `Unable to find code[${asked.code}] in system[${asked.system ?? ''}]`);
      return parameters([
        ['name', 'valueString', cs.name],
        ['version', 'valueString', cs.version],
        ['display', 'valueString', found.display ?? found.code],
        ...(found.definition ? ([['property', 'part', [{ name: 'code', valueCode: 'definition' }, { name: 'value', valueString: found.definition }]]] as Array<[string, string, unknown]>) : []),
      ]);
    },
    'CodeSystem/$validate-code': (call, input) => {
      const cs = definition(call, input, 'CodeSystem');
      const asked = codeOf(input);
      return validated(concepts(cs.concept).find((c) => c.code === asked.code), asked, `CodeSystem '${cs.url}'`);
    },
    'ConceptMap/$translate': (call, input) => {
      const asked = codeOf(input);
      const maps = call.id || input.text('url') ? [definition(call, input, 'ConceptMap')] : search.all('ConceptMap');
      const targetSystem = input.text('targetsystem');
      const matches = maps.flatMap((map) =>
        (map.group ?? [])
          .filter((g: any) => (!asked.system || g.source === asked.system) && (!targetSystem || g.target === targetSystem))
          .flatMap((g: any) => g.element.filter((e: any) => e.code === asked.code).flatMap((e: any) => (e.target ?? []).map((t: any) => ({ map, g, t }))))
      );
      return parameters([
        ['result', 'valueBoolean', matches.length > 0],
        ['message', 'valueString', matches.length ? 'Matches found' : 'No Matches found'],
        ...matches.map(({ map, g, t }): [string, string, unknown] => [
          'match',
          'part',
          [
            { name: 'equivalence', valueCode: t.equivalence },
            { name: 'concept', valueCoding: { system: g.target, code: t.code, ...(t.display ? { display: t.display } : {}) } },
            { name: 'source', valueUri: map.url },
          ],
        ]),
      ]);
    },

    'Measure/$evaluate-measure': (call, input) => {
      const measure = call.id ? target(call) : definition(call, input, 'Measure', 'measure');
      const [start, end] = [input.need('periodStart'), input.need('periodEnd')];
      const subject = input.text('subject');
      const kind = input.text('reportType') ?? (subject ? 'subject' : 'population');
      const type = kind === 'subject' ? 'individual' : kind === 'subject-list' ? 'subject-list' : 'summary';
      /** A population's criteria is a FHIR search, e.g. `Observation?code=8480-6`. */
      const patients = (criteria: any): Set<string> => {
        const [from, query = ''] = String(criteria.expression).split('?');
        repo.assertType(from);
        const params: Params = Object.fromEntries(new URLSearchParams(query));
        if (searchParamsOf(from).has('date')) params.date = [`ge${start}`, `le${end}`];
        const found = search.find(from, params);
        const link = searchParamsOf(from).get('patient');
        const refs = from === 'Patient' ? found.map((r) => `Patient/${r.id}`) : found.flatMap((r) => (link?.paths ?? []).flatMap((p) => valuesAt(r, p)).map((v) => v.reference));
        return new Set(refs.filter((r) => !subject || r === subject || r === `Patient/${subject}`));
      };
      const code = (p: any): string => p.code?.coding?.[0]?.code;
      const group = (measure.group ?? []).map((g: any) => {
        const sets = new Map<string, Set<string>>();
        for (const p of g.population ?? []) sets.set(code(p), patients(p.criteria));
        const [num, den] = [sets.get('numerator'), sets.get('denominator')];
        if (num && den) for (const s of num) if (!den.has(s)) num.delete(s);
        return {
          ...(g.code ? { code: g.code } : {}),
          population: (g.population ?? []).map((p: any) => ({ code: p.code, count: sets.get(code(p))!.size })),
          ...(num && den?.size ? { measureScore: { value: Math.round((num.size / den.size) * 1000) / 1000 } } : {}),
        };
      });
      return {
        resourceType: 'MeasureReport',
        id: randomUUID(),
        status: 'complete',
        type,
        measure: measure.url,
        ...(subject ? { subject: { reference: subject.includes('/') ? subject : `Patient/${subject}` } } : {}),
        date: new Date().toISOString(),
        period: { start, end },
        ...(group.length ? { group } : {}),
      };
    },
  };
}
