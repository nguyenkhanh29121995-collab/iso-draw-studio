import { describe, expect, it } from 'vitest';
import { fromCompose, fromKubernetes, parseYaml, parseYamlDocs } from '../../src/core/io/infra-import';
import { sniffText } from '../../src/core/io/text-import';

const COMPOSE = `
services:
  web:
    image: nginx:1.27
    ports: ["80:80", "443:443"]
    depends_on: [api]
  api:
    build: ./api
    depends_on:
      db:
        condition: service_healthy
      redis: { condition: service_started }
  db:
    image: postgres:16
    volumes:
      - pgdata:/var/lib/postgresql/data
  redis:
    image: redis:7-alpine
volumes:
  pgdata:
`;

const K8S = `
apiVersion: networking.k8s.io/v1
kind: Ingress
metadata:
  name: shop-ing
  namespace: store
spec:
  rules:
    - http:
        paths:
          - path: /
            backend:
              service:
                name: shop-svc
                port: { number: 80 }
---
apiVersion: v1
kind: Service
metadata:
  name: shop-svc
  namespace: store
spec:
  selector:
    app: shop
---
apiVersion: apps/v1
kind: Deployment
metadata:
  name: shop
  namespace: store
spec:
  replicas: 3
  template:
    metadata:
      labels:
        app: shop
        tier: web
    spec:
      containers:
        - name: shop
          image: shop:1.4
          envFrom:
            - configMapRef:
                name: shop-config
          env:
            - name: TOKEN
              valueFrom:
                secretKeyRef:
                  name: shop-secrets
                  key: token
      volumes:
        - name: cfg
          configMap:
            name: shop-config
---
apiVersion: v1
kind: ConfigMap
metadata:
  name: shop-config
  namespace: store
---
apiVersion: v1
kind: Secret
metadata:
  name: shop-secrets
  namespace: store
`;

describe('mini YAML parser', () => {
  it('parses nested maps, lists, inline flow and scalars', () => {
    const y = parseYaml(COMPOSE) as Record<string, never>;
    const services = y.services as Record<string, Record<string, unknown>>;
    expect(Object.keys(services)).toEqual(['web', 'api', 'db', 'redis']);
    expect(services.web.image).toBe('nginx:1.27');
    expect(services.web.ports).toEqual(['80:80', '443:443']);
    expect(Object.keys(services.api.depends_on as object)).toEqual(['db', 'redis']);
    expect((services.db.volumes as string[])[0]).toBe('pgdata:/var/lib/postgresql/data');
  });
  it('splits multi-doc manifests', () => {
    expect(parseYamlDocs(K8S)).toHaveLength(5);
  });
});

describe('docker-compose import', () => {
  it('builds typed nodes, dependency edges and volume nodes', () => {
    const page = fromCompose(COMPOSE);
    const byTitle = (t: string) => page.nodes.find((n) => n.text.title === t)!;
    expect(byTitle('db').type).toBe('database');
    expect(byTitle('redis').type).toBe('cache');
    expect(byTitle('web').type).toBe('gateway');
    expect(byTitle('web').data.ports).toContain('80:80');
    // web→api, api→db, api→redis, db→pgdata (volume)
    const names = page.edges.map((e) => {
      const f = page.nodes.find((n) => n.id === e.source.nodeId)!.text.title;
      const t = page.nodes.find((n) => n.id === e.target.nodeId)!.text.title;
      return `${f}>${t}`;
    });
    expect(names).toContain('web>api');
    expect(names).toContain('api>db');
    expect(names).toContain('api>redis');
    expect(names).toContain('db>pgdata');
    // every top-level node got laid out away from the stack-at-origin default
    const placed = page.nodes.filter((n) => !n.parentId);
    expect(new Set(placed.map((n) => `${n.transform.x},${n.transform.y}`)).size).toBe(placed.length);
  });
  it('rejects non-compose text', () => {
    expect(() => fromCompose('hello: world')).toThrow();
  });
});

describe('kubernetes import', () => {
  it('maps kinds, wires ingress→service→deployment and config references', () => {
    const page = fromKubernetes(K8S);
    const byTitle = (t: string) => page.nodes.find((n) => n.text.title === t)!;
    expect(byTitle('shop').type).toBe('deployment');
    expect(byTitle('shop').data.replicas).toBe('3');
    expect(byTitle('shop-svc').type).toBe('k8ssvc');
    expect(byTitle('store').type).toBe('namespace'); // namespace container
    expect(byTitle('shop').parentId).toBe(byTitle('store').id);
    const names = page.edges.map((e) => {
      const f = page.nodes.find((n) => n.id === e.source.nodeId)!.text.title;
      const t = page.nodes.find((n) => n.id === e.target.nodeId)!.text.title;
      return `${f}>${t}`;
    });
    expect(names).toContain('shop-ing>shop-svc'); // Ingress → Service
    expect(names).toContain('shop-svc>shop');      // Service → Deployment via selector
    expect(names).toContain('shop>shop-config');   // envFrom + volume (deduped)
    expect(names).toContain('shop>shop-secrets');  // env valueFrom
    expect(names.filter((x) => x === 'shop>shop-config')).toHaveLength(1);
  });
});

describe('sniffing', () => {
  it('detects compose and k8s in sniffText', () => {
    expect(sniffText(COMPOSE)).toBe('compose');
    expect(sniffText(K8S)).toBe('k8s');
    expect(sniffText('flowchart LR\na-->b')).toBe('mermaid');
  });
});
