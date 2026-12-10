/**
 * Infrastructure-as-code → diagram importers:
 *   - docker-compose.yml  → one page: services, dependencies, named volumes
 *   - Kubernetes manifests (multi-doc YAML) → one page: workloads, services,
 *     ingresses, config, grouped into namespace containers
 *
 * Ships its own tiny YAML reader (maps, lists, scalars, block strings,
 * multi-doc) so no dependency is needed; anchors/aliases and flow style
 * beyond simple cases are out of scope — fine for real-world compose/k8s
 * files, which are plain block YAML.
 */
import { runLayout } from '../layout';
import { createEdge, createNode, createPage } from '../model';
import type { DiagramNode, DiagramPage } from '../types';
import { fitContainers } from './text-import';

/* ------------------------------------------------------------------ YAML */

type Y = null | boolean | number | string | Y[] | { [k: string]: Y };

interface Line { indent: number; text: string; row: number }

function lines(src: string): Line[] {
  const out: Line[] = [];
  src.split(/\r?\n/).forEach((raw, row) => {
    // strip comments that are not inside quotes (good enough: cut at " #")
    let t = raw.replace(/\t/g, '  ');
    if (/^\s*#/.test(t)) return;
    const hash = t.search(/\s#(?=(?:[^"']*["'][^"']*["'])*[^"']*$)/);
    if (hash >= 0) t = t.slice(0, hash);
    if (!t.trim()) return;
    out.push({ indent: t.match(/^ */)![0].length, text: t.trim(), row });
  });
  return out;
}

function scalar(s: string): Y {
  const t = s.trim();
  if (t === '' || t === '~' || t === 'null') return null;
  if (t === 'true') return true;
  if (t === 'false') return false;
  if (/^-?\d+$/.test(t)) return Number(t);
  if (/^-?\d*\.\d+$/.test(t)) return Number(t);
  if ((t.startsWith('"') && t.endsWith('"')) || (t.startsWith("'") && t.endsWith("'"))) return t.slice(1, -1);
  if (t.startsWith('[') && t.endsWith(']')) {
    const inner = t.slice(1, -1).trim();
    return inner ? inner.split(',').map((x) => scalar(x)) : [];
  }
  if (t.startsWith('{') && t.endsWith('}')) {
    const obj: { [k: string]: Y } = {};
    for (const part of t.slice(1, -1).split(',')) {
      const i = part.indexOf(':');
      if (i > 0) obj[String(scalar(part.slice(0, i)))] = scalar(part.slice(i + 1));
    }
    return obj;
  }
  return t.replace(/^[&*]\S+\s*/, ''); // ignore anchors/aliases, keep the rest as text
}

/** Splits "key: value" at the first colon that isn't inside quotes/brackets. */
function splitKey(text: string): [string, string] | null {
  let depth = 0, quote = '';
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) { if (ch === quote) quote = ''; continue; }
    if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '[' || ch === '{') depth++;
    else if (ch === ']' || ch === '}') depth--;
    else if (ch === ':' && depth === 0 && (i + 1 === text.length || text[i + 1] === ' ')) {
      return [text.slice(0, i).trim().replace(/^["']|["']$/g, ''), text.slice(i + 1).trim()];
    }
  }
  return null;
}

function parseBlock(ls: Line[], start: number, indent: number): [Y, number] {
  if (start >= ls.length || ls[start].indent < indent) return [null, start];
  // list?
  if (ls[start].text.startsWith('- ') || ls[start].text === '-') {
    const arr: Y[] = [];
    let i = start;
    const listIndent = ls[start].indent;
    while (i < ls.length && ls[i].indent === listIndent && (ls[i].text.startsWith('- ') || ls[i].text === '-')) {
      const rest = ls[i].text === '-' ? '' : ls[i].text.slice(2);
      if (!rest) { const [v, ni] = parseBlock(ls, i + 1, listIndent + 1); arr.push(v); i = ni; continue; }
      const kv = splitKey(rest);
      if (kv && (kv[1] === '' || true)) {
        // the item is a map whose first entry sits on the dash line
        const sub: Line[] = [{ indent: listIndent + 2, text: rest, row: ls[i].row }];
        let j = i + 1;
        while (j < ls.length && ls[j].indent > listIndent) { sub.push(ls[j]); j++; }
        const [v] = parseBlock(sub, 0, listIndent + 1);
        arr.push(v); i = j;
      } else { arr.push(scalar(rest)); i++; }
    }
    return [arr, i];
  }
  // map
  const obj: { [k: string]: Y } = {};
  let i = start;
  const mapIndent = ls[start].indent;
  while (i < ls.length && ls[i].indent === mapIndent && !ls[i].text.startsWith('- ')) {
    const kv = splitKey(ls[i].text);
    if (!kv) { i++; continue; }
    const [key, val] = kv;
    if (val === '' || val === '|' || val === '>' || val === '|-' || val === '>-') {
      if (val === '') { const [v, ni] = parseBlock(ls, i + 1, mapIndent + 1); obj[key] = v; i = ni; }
      else {
        // block scalar: consume deeper lines as text
        let j = i + 1; const parts: string[] = [];
        while (j < ls.length && ls[j].indent > mapIndent) { parts.push(ls[j].text); j++; }
        obj[key] = parts.join(val.startsWith('|') ? '\n' : ' ');
        i = j;
      }
    } else { obj[key] = scalar(val); i++; }
  }
  return [obj, i];
}

export function parseYaml(src: string): Y {
  const ls = lines(src);
  if (!ls.length) return null;
  return parseBlock(ls, 0, 0)[0];
}

export function parseYamlDocs(src: string): Y[] {
  return src.split(/^---\s*$/m).map((doc) => parseYaml(doc)).filter((d) => d !== null);
}

const asObj = (v: Y): { [k: string]: Y } => (v && typeof v === 'object' && !Array.isArray(v) ? v : {});
const asArr = (v: Y): Y[] => (Array.isArray(v) ? v : []);
const asStr = (v: Y): string => (typeof v === 'string' ? v : typeof v === 'number' || typeof v === 'boolean' ? String(v) : '');

/* --------------------------------------------------------- docker compose */

const IMAGE_KIND: [RegExp, string][] = [
  [/postgres|mysql|mariadb|mongo|cockroach|mssql|oracle|clickhouse|elasticsearch|opensearch|cassandra|influx/i, 'database'],
  [/redis|memcached|valkey|keydb/i, 'cache'],
  [/kafka|rabbitmq|nats|activemq|mosquitto|pulsar|zeromq/i, 'queue'],
  [/nginx|traefik|haproxy|caddy|envoy|kong/i, 'gateway'],
  [/minio|s3|seaweed|azurite/i, 'storage'],
  [/grafana|kibana|metabase|superset/i, 'webapp'],
  [/node|react|vue|next|frontend|web/i, 'webapp']
];

function serviceType(name: string, image: string): string {
  for (const [re, kind] of IMAGE_KIND) if (re.test(image) || re.test(name)) return kind;
  if (/api|backend|service/i.test(name)) return 'api';
  return 'server';
}

export function fromCompose(src: string): DiagramPage {
  const y = asObj(parseYaml(src));
  const services = asObj(y.services);
  const names = Object.keys(services);
  if (!names.length) throw new Error('No services: found — is this a docker-compose file?');
  const page = createPage('docker-compose');
  const L = page.layers[0].id;
  const byName = new Map<string, DiagramNode>();

  for (const name of names) {
    const svc = asObj(services[name]);
    const image = asStr(svc.image) || (svc.build !== undefined ? 'build: local' : '');
    const ports = asArr(svc.ports).map(asStr).filter(Boolean).join(', ');
    const n = createNode(serviceType(name, image), 0, 0, L, { text: { title: name, ...(image ? { subtitle: image.split('@')[0] } : {}) } });
    n.data = { ...(image ? { image } : {}), ...(ports ? { ports } : {}) };
    byName.set(name, n); page.nodes.push(n);
  }
  // edges: depends_on (list or map form) and legacy links
  for (const name of names) {
    const svc = asObj(services[name]);
    const deps = Array.isArray(svc.depends_on) ? asArr(svc.depends_on).map(asStr) : Object.keys(asObj(svc.depends_on));
    const links = asArr(svc.links).map((l) => asStr(l).split(':')[0]);
    for (const dep of [...deps, ...links]) {
      const to = byName.get(dep);
      if (to) page.edges.push(createEdge(byName.get(name)!.id, to.id, L, { style: { arrowEnd: 'arrow' } }));
    }
  }
  // named volumes → storage nodes, dashed edges from the services that mount them
  const volumes = Object.keys(asObj(y.volumes));
  for (const vol of volumes) {
    const users = names.filter((name) => asArr(asObj(services[name]).volumes).some((v) => asStr(v).split(':')[0] === vol || asStr(asObj(v).source) === vol));
    if (!users.length) continue;
    const vn = createNode('storage', 0, 0, L, { text: { title: vol, subtitle: 'volume' } });
    page.nodes.push(vn);
    for (const user of users) page.edges.push(createEdge(byName.get(user)!.id, vn.id, L, { style: { dash: 'dashed', arrowEnd: 'none' } }));
  }
  layoutInfra(page);
  return page;
}

/* ------------------------------------------------------------- kubernetes */

const K8S_KIND: Record<string, string> = {
  Deployment: 'deployment', StatefulSet: 'statefulset', DaemonSet: 'deployment', ReplicaSet: 'deployment',
  Pod: 'k8spod', Service: 'k8ssvc', Ingress: 'ingress', ConfigMap: 'configmap', Secret: 'secret',
  CronJob: 'cronjob', Job: 'cronjob'
};

export function fromKubernetes(src: string): DiagramPage {
  const docs = parseYamlDocs(src).map(asObj).filter((d) => asStr(d.kind) && asObj(d.metadata).name !== undefined);
  const drawable = docs.filter((d) => K8S_KIND[asStr(d.kind)]);
  if (!drawable.length) throw new Error('No Kubernetes objects found (Deployment, Service, Ingress, …).');
  const page = createPage('Kubernetes');
  const L = page.layers[0].id;
  const namespaces = new Map<string, DiagramNode>();
  const nodeFor = new Map<string, DiagramNode>(); // "ns/kind/name"
  const keyOf = (d: { [k: string]: Y }) => `${asStr(asObj(d.metadata).namespace) || 'default'}/${asStr(d.kind)}/${asStr(asObj(d.metadata).name)}`;

  const nsContainer = (ns: string): DiagramNode | undefined => {
    if (!ns || ns === 'default') return undefined;
    let c = namespaces.get(ns);
    if (!c) { c = createNode('namespace', 0, 0, L, { text: { title: ns } }); namespaces.set(ns, c); page.nodes.unshift(c); }
    return c;
  };

  for (const d of drawable) {
    const meta = asObj(d.metadata);
    const kind = asStr(d.kind);
    const n = createNode(K8S_KIND[kind], 0, 0, L, { text: { title: asStr(meta.name), subtitle: kind } });
    const replicas = asObj(d.spec).replicas;
    if (typeof replicas === 'number') n.data = { replicas: String(replicas) };
    const parent = nsContainer(asStr(meta.namespace));
    if (parent) n.parentId = parent.id;
    nodeFor.set(keyOf(d), n); page.nodes.push(n);
  }

  const find = (ns: string, kind: string, name: string) => nodeFor.get(`${ns || 'default'}/${kind}/${name}`);
  const linked = new Set<string>();
  const link = (a?: DiagramNode, b?: DiagramNode, dash?: 'dashed') => {
    if (!a || !b || a === b || linked.has(a.id + '>' + b.id)) return;
    linked.add(a.id + '>' + b.id);
    page.edges.push(createEdge(a.id, b.id, L, { style: { arrowEnd: 'arrow', ...(dash ? { dash } : {}) } }));
  };

  for (const d of drawable) {
    const kind = asStr(d.kind), spec = asObj(d.spec), meta = asObj(d.metadata);
    const ns = asStr(meta.namespace);
    const self = nodeFor.get(keyOf(d))!;
    if (kind === 'Ingress') {
      // Ingress → Service (new and legacy backend shapes)
      for (const rule of asArr(spec.rules)) for (const path of asArr(asObj(asObj(rule).http).paths)) {
        const backend = asObj(asObj(path).backend);
        const svc = asStr(asObj(backend.service).name) || asStr(backend.serviceName);
        if (svc) link(self, find(ns, 'Service', svc));
      }
      const dflt = asObj(spec.defaultBackend);
      const dsvc = asStr(asObj(dflt.service).name);
      if (dsvc) link(self, find(ns, 'Service', dsvc));
    }
    if (kind === 'Service') {
      // Service → workload whose pod-template labels contain the selector
      const selector = asObj(spec.selector);
      const wants = Object.entries(selector).map(([k, v]) => [k, asStr(v)] as const);
      if (wants.length) for (const other of drawable) {
        if (!/^(Deployment|StatefulSet|DaemonSet|ReplicaSet|Pod)$/.test(asStr(other.kind))) continue;
        if ((asStr(asObj(other.metadata).namespace) || 'default') !== (ns || 'default')) continue;
        const labels = asStr(other.kind) === 'Pod'
          ? asObj(asObj(other.metadata).labels)
          : asObj(asObj(asObj(asObj(asObj(other.spec).template).metadata)).labels);
        if (wants.every(([k, v]) => asStr(labels[k]) === v)) link(self, nodeFor.get(keyOf(other)));
      }
    }
    // workload → ConfigMap / Secret references
    if (/^(Deployment|StatefulSet|DaemonSet|ReplicaSet|Pod|CronJob|Job)$/.test(kind)) {
      const podSpec = kind === 'Pod' ? spec
        : kind === 'CronJob' ? asObj(asObj(asObj(asObj(spec.jobTemplate).spec).template).spec)
        : asObj(asObj(spec.template).spec);
      const refs: [string, string][] = [];
      for (const v of asArr(podSpec.volumes)) {
        const vol = asObj(v);
        const cm = asStr(asObj(vol.configMap).name); if (cm) refs.push(['ConfigMap', cm]);
        const sec = asStr(asObj(vol.secret).secretName); if (sec) refs.push(['Secret', sec]);
      }
      for (const c of asArr(podSpec.containers)) {
        const cont = asObj(c);
        for (const ef of asArr(cont.envFrom)) {
          const e = asObj(ef);
          const cm = asStr(asObj(e.configMapRef).name); if (cm) refs.push(['ConfigMap', cm]);
          const sec = asStr(asObj(e.secretRef).name); if (sec) refs.push(['Secret', sec]);
        }
        for (const ev of asArr(cont.env)) {
          const vf = asObj(asObj(ev).valueFrom);
          const cm = asStr(asObj(vf.configMapKeyRef).name); if (cm) refs.push(['ConfigMap', cm]);
          const sec = asStr(asObj(vf.secretKeyRef).name); if (sec) refs.push(['Secret', sec]);
        }
      }
      for (const [kindRef, name] of refs) link(self, find(ns, kindRef, name), 'dashed');
    }
  }
  layoutInfra(page);
  fitContainers(page);
  return page;
}

/* ---------------------------------------------------------------- layout */

function layoutInfra(page: DiagramPage) {
  const top = page.nodes.filter((n) => !n.parentId);
  const pos = runLayout(
    top.map((n) => ({ id: n.id, ...n.transform })),
    page.edges.map((e) => ({ from: e.source.nodeId, to: e.target.nodeId })),
    { kind: 'hierarchical', direction: 'TB', gapX: 80, gapY: 60 }
  );
  for (const n of top) { const p = pos.get(n.id); if (p) { n.transform.x = p.x; n.transform.y = p.y; } }
}

/** Looser sniffing used by the importer UI. */
export function sniffInfra(src: string): 'compose' | 'k8s' | null {
  if (/^\s*(apiVersion|kind)\s*:/m.test(src) && /^\s*kind\s*:/m.test(src)) return 'k8s';
  if (/^services\s*:/m.test(src) || /^\s{0,2}services\s*:/m.test(src)) return 'compose';
  return null;
}
