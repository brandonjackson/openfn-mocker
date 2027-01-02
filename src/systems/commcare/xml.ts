/**
 * XForm XML to the JSON CommCare stores (`convert_xform_to_json`): text nodes
 * become strings, attributes `@name` keys, repeated elements lists, and text
 * beside attributes `#text`. Throws on anything that is not well formed.
 */
export type Json = string | { [key: string]: any };

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescape = (s: string) =>
  s.replace(/&(?:#x([0-9a-f]+)|#(\d+)|(\w+));/gi, (whole, hex, dec, name) =>
    hex ? String.fromCodePoint(parseInt(hex, 16)) : dec ? String.fromCodePoint(Number(dec)) : ENTITIES[name] ?? whole
  );
const local = (name: string) => (name.startsWith('xmlns') ? name : name.replace(/^.*:/, ''));

export function parseXForm(xml: string): { name: string; form: { [key: string]: any } } {
  const src = xml.replace(/<\?[\s\S]*?\?>|<!--[\s\S]*?-->/g, '').trim();
  const token = /<!\[CDATA\[([\s\S]*?)\]\]>|<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|([^<]+)/y;
  type Node = { name: string; attrs: Record<string, string>; kids: Array<[string, Json]>; text: string };
  const stack: Node[] = [];
  let root: [string, Json] | undefined;
  const close = (n: Node): Json => {
    const out: { [key: string]: any } = { ...n.attrs };
    for (const [k, v] of n.kids) out[k] = k in out ? [...(Array.isArray(out[k]) ? out[k] : [out[k]]), v] : v;
    const text = n.text.trim();
    if (!Object.keys(out).length) return text;
    if (text) out['#text'] = text;
    return out;
  };
  const end = (n: Node) => {
    const value = close(n);
    const parent = stack.at(-1);
    if (parent) parent.kids.push([n.name, value]);
    else root = [n.name, value];
  };
  while (token.lastIndex < src.length) {
    const at = token.lastIndex;
    const m = token.exec(src);
    if (!m || (root && !stack.length)) throw new Error(`not well-formed (invalid token) at ${at}`);
    const [, cdata, closing, tag, attrs, selfClose, text] = m;
    if (cdata !== undefined || text !== undefined) {
      const top = stack.at(-1);
      if (top) top.text += cdata ?? unescape(text);
      else if ((cdata ?? text).trim()) throw new Error('text outside the root element');
    } else if (closing) {
      const top = stack.pop();
      if (!top || top.name !== local(tag)) throw new Error(`mismatched tag ${tag}`);
      end(top);
    } else {
      const node: Node = { name: local(tag), attrs: {}, kids: [], text: '' };
      for (const a of attrs.matchAll(/([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) node.attrs[`@${local(a[1])}`] = unescape(a[2] ?? a[3]);
      if (selfClose) end(node);
      else stack.push(node);
    }
  }
  if (!root || stack.length) throw new Error('no element found');
  const form = typeof root[1] === 'string' ? { '#text': root[1] } : root[1];
  return { name: root[0], form: { '#type': root[0], ...form } };
}

/** Every `<case>` block in a form, however deep. */
export function caseBlocks(node: any): Array<{ [key: string]: any }> {
  if (Array.isArray(node)) return node.flatMap(caseBlocks);
  if (!node || typeof node !== 'object') return [];
  return Object.entries(node).flatMap(([k, v]) => {
    if (k !== 'case') return caseBlocks(v);
    return (Array.isArray(v) ? v : [v]).filter((c: any) => c && typeof c === 'object' && (c['@case_id'] || c.case_id));
  });
}
