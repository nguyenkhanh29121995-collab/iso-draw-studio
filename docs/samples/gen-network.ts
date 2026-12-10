/* Generates "Hệ thống mạng doanh nghiệp" — an Iso Draw page with effects, a keyframe timeline and a
 * step-by-step simulation. Run from the project root:  npx vite-node <this file> -- <out.json>  */
import { writeFileSync } from 'node:fs';
import { createDocument, createEdge, createNode, createPage, type NodeInit, type EdgeInit } from 'C:/Users/khanh.nguyen1/Desktop/ai-project/iso-draw-studio/src/core/model';
import { toJson, fromJson } from 'C:/Users/khanh.nguyen1/Desktop/ai-project/iso-draw-studio/src/core/io/export';
import { checkIntegrity } from 'C:/Users/khanh.nguyen1/Desktop/ai-project/iso-draw-studio/src/core/schema';
import type { DiagramNode, DiagramEdge, ShapeEffect } from 'C:/Users/khanh.nguyen1/Desktop/ai-project/iso-draw-studio/src/core/types';
import type { Timeline, TimelineTrack } from 'C:/Users/khanh.nguyen1/Desktop/ai-project/iso-draw-studio/src/core/timeline';
import type { Simulation, SimStep } from 'C:/Users/khanh.nguyen1/Desktop/ai-project/iso-draw-studio/src/core/simulation';

const page = createPage('Hệ thống mạng doanh nghiệp — Timeline & Simulation');
const L = page.layers[0].id;
page.background = { color: '#f4f7fb', grid: true, gridSize: 20 };
const ISO_EL = Math.atan(1 / Math.SQRT2), AZ = Math.PI / 4;

const C = { edge: '#3b6fb6', dmz: '#c0532b', app: '#2e8790', data: '#6a46b0', ops: '#7a7a7a', branch: '#3f8f3a', dr: '#b07a12' };

/* ------------------------------------------------------------------ blocks (x, y = centre) */
const N: Record<string, DiagramNode> = {};
function zone(key: string, type: string, x: number, y: number, w: number, h: number, title: string, color: string, sub?: string) {
  const n = createNode(type, x, y, L, { transform: { width: w, height: h } as any, text: { title, subtitle: sub }, style: { stroke: color, fill: color + '14' } as any });
  page.nodes.unshift(n); N[key] = n; return n;
}
function block(key: string, type: string, x: number, y: number, title: string, sub: string, o: NodeInit & { parent?: string; effect?: ShapeEffect; fx?: number } = {}) {
  const { parent, effect, fx, ...init } = o;
  const n = createNode(type, x, y, L, {
    ...init, parentId: parent ? N[parent].id : undefined, text: { title, subtitle: sub },
    style: { ...(effect ? { effect, effectSpeed: fx ?? 1 } : {}), ...init.style } as any,
    tooltip: `${title} — ${sub}`,
  });
  page.nodes.push(n); N[key] = n; return n;
}

// zones
zone('z_inet', 'region', 230, 470, 380, 820, 'Internet', C.edge, 'Khách hàng & đối tác');
zone('z_dmz', 'subnet', 690, 470, 420, 820, 'DMZ — Edge', C.dmz, '10.0.0.0/24');
zone('z_core', 'vpc', 1440, 470, 980, 820, 'Data Center chính — HCM', C.app, 'VPC 10.10.0.0/16');
zone('z_app', 'subnet', 1300, 340, 620, 470, 'App tier', C.app, '10.10.1.0/24 · K8s');
zone('z_data', 'subnet', 1300, 740, 620, 230, 'Data tier', C.data, '10.10.2.0/24');
zone('z_ops', 'subnet', 1800, 470, 200, 760, 'Ops / SOC', C.ops, '10.10.9.0/24');
zone('z_branch', 'subnet', 470, 1120, 820, 300, 'Chi nhánh Hà Nội', C.branch, '172.16.0.0/22 · SD-WAN');
zone('z_dr', 'region', 2240, 470, 360, 820, 'DR site — Singapore', C.dr, 'Active / standby');

// internet
block('users', 'crowd', 150, 260, 'Người dùng', 'Web · 40k phiên', { parent: 'z_inet', count: 30 });
block('mobile', 'phone', 320, 260, 'Mobile app', 'iOS / Android', { parent: 'z_inet', effect: 'float' });
block('dns', 'dns', 150, 470, 'DNS', 'Anycast · GeoDNS', { parent: 'z_inet' });
block('cdn', 'cdn', 320, 470, 'CDN', 'Cache tĩnh · 92% hit', { parent: 'z_inet', effect: 'float', fx: .7 });
block('attacker', 'user', 230, 720, 'Botnet', 'Nguồn tấn công DDoS', { parent: 'z_inet', hidden: false, style: { fill: '#f3d2cc' } as any });

// DMZ
block('isp', 'router', 600, 260, 'Edge Router', 'BGP · 2 ISP', { parent: 'z_dmz', effect: 'spin', fx: .4 });
block('fw', 'firewall', 780, 260, 'NGFW', 'Cluster HA · IPS', { parent: 'z_dmz', effect: 'pulse' });
block('waf', 'gateway', 600, 470, 'WAF', 'OWASP · rate limit', { parent: 'z_dmz' });
block('lb', 'lb', 780, 470, 'Load Balancer', 'L7 · TLS offload', { parent: 'z_dmz', meter: 35, effect: 'alert', fx: 1.2 });
block('vpn', 'firewall', 690, 720, 'VPN Concentrator', 'IPsec · site-to-site', { parent: 'z_dmz' });

// core / app tier
block('core', 'switch', 1060, 160, 'Core Switch', 'Spine 2×100G', { parent: 'z_app', effect: 'pulse', fx: .6 });
block('gw', 'gateway', 1060, 330, 'API Gateway', 'Kong · OAuth2', { parent: 'z_app', meter: 30 });
block('auth', 'auth', 1060, 490, 'Auth', 'Keycloak', { parent: 'z_app' });
block('web', 'pod', 1260, 200, 'Web pods', '×6 replicas', { parent: 'z_app', meter: 40, detailCount: 6 });
block('order', 'microservice', 1260, 360, 'Order svc', '×4 replicas', { parent: 'z_app', meter: 45 });
block('pay', 'payment', 1260, 500, 'Payment svc', 'PCI-DSS', { parent: 'z_app' });
block('cache', 'cache', 1460, 200, 'Redis', 'Cluster 3 node', { parent: 'z_app', meter: 25 });
block('mq', 'broker', 1460, 360, 'Kafka', 'orders · events', { parent: 'z_app', effect: 'bounce', fx: .5, detailCount: 4 });
block('worker', 'worker', 1460, 500, 'Workers', 'Xử lý nền', { parent: 'z_app' });

// data tier
block('dbp', 'database', 1120, 740, 'PostgreSQL', 'Primary', { parent: 'z_data', meter: 40, effect: 'alert' });
block('dbr', 'database', 1300, 740, 'Read replica', 'Async', { parent: 'z_data' });
block('s3', 'storage', 1480, 740, 'Object storage', 'Ảnh · hoá đơn', { parent: 'z_data' });

// ops
block('mon', 'monitoring', 1800, 220, 'Monitoring', 'Prometheus · Grafana', { parent: 'z_ops', effect: 'pulse', fx: .8 });
block('siem', 'logging', 1800, 470, 'SIEM', 'Log & cảnh báo', { parent: 'z_ops', effect: 'pulse', fx: 1.4 });
block('ci', 'cicd', 1800, 720, 'CI / CD', 'GitOps', { parent: 'z_ops' });

// branch
block('b_users', 'crowd', 200, 1120, 'Nhân viên', '120 người', { parent: 'z_branch', count: 14 });
block('b_ap', 'wifi', 400, 1120, 'Wi-Fi', 'WPA3-Enterprise', { parent: 'z_branch', effect: 'pulse', fx: .7 });
block('b_sw', 'switch', 580, 1120, 'Access Switch', 'PoE · VLAN', { parent: 'z_branch' });
block('b_rt', 'router', 760, 1120, 'SD-WAN Edge', 'MPLS + 4G', { parent: 'z_branch', effect: 'spin', fx: .3 });

// DR
block('dr_db', 'database', 2240, 300, 'DB standby', 'Streaming replica', { parent: 'z_dr', status: 'ok' });
block('dr_app', 'k8s', 2240, 500, 'K8s standby', 'Warm · 2 node', { parent: 'z_dr', style: { opacity: .75 } as any });
block('backup', 'backup', 2240, 700, 'Backup', 'Snapshot 15 phút', { parent: 'z_dr' });

/* ------------------------------------------------------------------ connectors */
const E: Record<string, DiagramEdge> = {};
function link(key: string, a: string, b: string, label: string | undefined, color: string, o: EdgeInit & { dash?: boolean } = {}) {
  const { dash, ...init } = o;
  const e = createEdge(N[a].id, N[b].id, L, { label, ...init, style: { color, width: 2.4, flow: true, flowSpeed: 1, ...(dash ? { dash: 'dashed' as any } : {}), ...init.style } });
  page.edges.push(e); E[key] = e; return e;
}
link('u_dns', 'users', 'dns', 'DNS', C.edge, { style: { flow: false } });
link('u_cdn', 'users', 'cdn', 'HTTPS', C.edge);
link('m_cdn', 'mobile', 'cdn', 'HTTPS', C.edge);
link('cdn_isp', 'cdn', 'isp', 'origin', C.edge);
link('bot_isp', 'attacker', 'isp', undefined, '#d33b2c', { dash: true, style: { flow: false, opacity: .35 } });
link('isp_fw', 'isp', 'fw', '2×10G', C.dmz);
link('fw_waf', 'fw', 'waf', undefined, C.dmz);
link('waf_lb', 'waf', 'lb', undefined, C.dmz);
link('lb_core', 'lb', 'core', 'VLAN 10', C.dmz);
link('core_gw', 'core', 'gw', undefined, C.app);
link('gw_auth', 'gw', 'auth', 'JWT', C.app, { style: { flow: false } });
link('gw_web', 'gw', 'web', undefined, C.app);
link('gw_order', 'gw', 'order', undefined, C.app);
link('order_pay', 'order', 'pay', 'gRPC', C.app);
link('web_cache', 'web', 'cache', 'GET', C.app);
link('order_mq', 'order', 'mq', 'publish', C.app);
link('mq_worker', 'mq', 'worker', 'consume', C.app);
link('order_db', 'order', 'dbp', 'SQL', C.data);
link('worker_s3', 'worker', 's3', 'PUT', C.data);
link('db_repl', 'dbp', 'dbr', 'WAL', C.data, { dash: true });
link('web_dbr', 'web', 'dbr', 'read', C.data, { style: { flow: false } });
link('core_mon', 'core', 'mon', 'metrics', C.ops, { dash: true });
link('fw_siem', 'fw', 'siem', 'syslog', C.ops, { dash: true, router: 'orthogonal' });
link('ci_web', 'ci', 'web', 'deploy', C.ops, { dash: true, style: { flow: false } });
link('b_u_ap', 'b_users', 'b_ap', undefined, C.branch);
link('b_ap_sw', 'b_ap', 'b_sw', undefined, C.branch);
link('b_sw_rt', 'b_sw', 'b_rt', undefined, C.branch);
link('b_vpn', 'b_rt', 'vpn', 'IPsec tunnel', C.branch, { dash: true });
link('vpn_core', 'vpn', 'core', undefined, C.branch);
link('db_dr', 'dbp', 'dr_db', 'replication', C.dr, { dash: true, router: 'orthogonal' });
link('s3_bk', 's3', 'backup', 'snapshot', C.dr, { dash: true, router: 'orthogonal', style: { flow: false } });
link('dr_link', 'dr_db', 'dr_app', undefined, C.dr, { style: { flow: false } });

/* ------------------------------------------------------------------ timeline: "dựng hệ thống" (18 s) */
const id = (k: string) => (N[k] ?? E[k]).id;
const tracks: TimelineTrack[] = [];
let tn = 0;
const cam = (at: number, x: number, y: number, zoom: number, az = AZ, el = ISO_EL) => ({ at, value: { x, y, zoom, az, el } });
tracks.push({ id: 't-cam', kind: 'camera', group: 'Camera', easing: 'easeInOut', keys: [
  cam(0, 1200, 600, .42), cam(2500, 300, 500, .7), cam(6000, 700, 470, .75), cam(10000, 1300, 470, .62),
  cam(13500, 1700, 600, .55), cam(16000, 2200, 470, .7), cam(18000, 1200, 600, .42),
] });
function appear(keys: string[], at: number, group: string, gap = 180) {
  keys.forEach((k, i) => {
    const t = at + i * gap;
    tracks.push({ id: `t-s${tn++}`, kind: 'shape', target: id(k), group, easing: 'easeOut', keys: [{ at: 0, value: 0 }, { at: t, value: 0 }, { at: t + 400, value: 1.12 }, { at: t + 600, value: 1 }] });
  });
}
function packets(keys: string[], at: number, group: string, len = 1800, gap = 350) {
  keys.forEach((k, i) => {
    const t = at + i * gap;
    tracks.push({ id: `t-c${tn++}`, kind: 'connector', target: id(k), group, keys: [{ at: t, value: 0 }, { at: t + len, value: 1 }] });
  });
}
function spot(k: string, at: number, len: number, group = 'Spotlight') {
  tracks.push({ id: `t-p${tn++}`, kind: 'spotlight', target: id(k), group, easing: 'easeInOut', keys: [{ at, value: 0 }, { at: at + 300, value: 1 }, { at: at + len, value: 1 }, { at: at + len + 300, value: 0 }] });
}
appear(['users', 'mobile', 'dns', 'cdn', 'attacker'], 800, '1 · Internet');
appear(['isp', 'fw', 'waf', 'lb', 'vpn'], 3500, '2 · DMZ');
packets(['u_cdn', 'm_cdn', 'cdn_isp', 'isp_fw', 'fw_waf', 'waf_lb'], 4200, '2 · DMZ');
spot('fw', 5200, 1600);
appear(['core', 'gw', 'auth', 'web', 'order', 'pay', 'cache', 'mq', 'worker'], 6800, '3 · App tier', 140);
appear(['dbp', 'dbr', 's3'], 8600, '4 · Data tier');
packets(['lb_core', 'core_gw', 'gw_order', 'order_pay', 'order_mq', 'mq_worker', 'order_db', 'worker_s3'], 8400, '3 · App tier', 1600, 300);
spot('order', 9600, 1500);
appear(['mon', 'siem', 'ci'], 11200, '5 · Ops');
appear(['b_users', 'b_ap', 'b_sw', 'b_rt'], 12200, '6 · Chi nhánh', 160);
packets(['b_u_ap', 'b_ap_sw', 'b_sw_rt', 'b_vpn', 'vpn_core'], 12800, '6 · Chi nhánh', 1500, 280);
appear(['dr_db', 'dr_app', 'backup'], 14500, '7 · DR');
packets(['db_repl', 'db_dr', 's3_bk'], 15000, '7 · DR', 1800, 400);
spot('dr_db', 15400, 1500);
const timeline: Timeline = { duration: 18000, loop: false, tracks };

/* ------------------------------------------------------------------ simulation: một ngày vận hành */
let sn = 0;
const ch = (k: string, prop: any, value: any, atMs?: number) => ({ id: `c${sn++}`, targetId: id(k), prop, value, ...(atMs != null ? { atMs } : {}) });
const fl = (route: string[], kind: any, o: any = {}) => ({ id: `f${sn++}`, route: route.map(id), kind, intervalMs: 600, speed: 1, ...o });
const camS = (x: number, y: number, zoom: number) => ({ x, y, zoom, az: AZ, el: ISO_EL });
const steps: SimStep[] = [
  { id: 's1', title: 'Bình thường — người dùng mua hàng', tag: { text: 'Normal', tone: 'good' }, durationMs: 7000,
    explanation: 'Yêu cầu đi qua CDN → Edge Router → NGFW → WAF → Load Balancer → API Gateway → Order service. Order ghi vào PostgreSQL và đẩy sự kiện vào Kafka cho worker xử lý nền.',
    camera: camS(1000, 470, .5),
    flows: [
      fl(['u_cdn', 'cdn_isp', 'isp_fw', 'fw_waf', 'waf_lb', 'lb_core', 'core_gw', 'gw_order'], 'request', { label: 'POST /orders', carrier: 'actor', onArrival: 'reply', replyLabel: '201 · 84 ms', intervalMs: 1400 }),
      fl(['order_db'], 'write', { startMs: 1500, intervalMs: 900, label: 'INSERT order' }),
      fl(['order_mq', 'mq_worker'], 'message', { startMs: 2000, intervalMs: 800, onArrival: 'enqueue', label: 'order.created' }),
      fl(['web_cache'], 'request', { intervalMs: 500, onArrival: 'success', arrivalText: 'HIT' }),
      fl(['db_repl'], 'heartbeat', { intervalMs: 1200 }),
    ],
    changes: [ch('lb', 'meter', 35), ch('gw', 'meter', 30), ch('order', 'meter', 45), ch('dbp', 'meter', 40)],
    metrics: [{ id: 'm1', label: 'RPS', value: '2 400', tone: 'good' }, { id: 'm2', label: 'p95', value: '120 ms', tone: 'good' }, { id: 'm3', label: 'Lỗi', value: '0.1%', tone: 'good' }],
    focusIds: [id('gw'), id('order')] },
  { id: 's2', title: 'Flash sale — tải tăng gấp 5', tag: { text: 'Peak', tone: 'warn' }, durationMs: 7000,
    explanation: 'Lưu lượng tăng vọt. Load Balancer và Order service nóng lên; Kubernetes tự scale thêm pod. Redis gánh phần lớn lượt đọc nên DB vẫn ổn.',
    camera: camS(1250, 380, .62),
    flows: [
      fl(['u_cdn', 'cdn_isp', 'isp_fw', 'fw_waf', 'waf_lb', 'lb_core', 'core_gw', 'gw_order'], 'request', { intervalMs: 300, speed: 1.4, label: 'POST /orders' }),
      fl(['m_cdn', 'cdn_isp', 'isp_fw', 'fw_waf', 'waf_lb', 'lb_core', 'core_gw', 'gw_web'], 'request', { intervalMs: 350, speed: 1.4 }),
      fl(['web_cache'], 'request', { intervalMs: 200, onArrival: 'success', arrivalText: 'HIT' }),
      fl(['order_mq', 'mq_worker'], 'message', { intervalMs: 300, onArrival: 'enqueue' }),
      fl(['order_db'], 'slow', { intervalMs: 400, label: 'INSERT (chậm)' }),
    ],
    changes: [ch('lb', 'meter', 78), ch('lb', 'state', 'hot'), ch('order', 'meter', 88, 1500), ch('order', 'state', 'hot', 1500),
      ch('order', 'sublabel', '×12 replicas (HPA)', 3500), ch('order', 'detail', 12, 3500), ch('order', 'meter', 62, 5000),
      ch('mq', 'effect', 'pulse'), ch('dbp', 'meter', 70, 2000)],
    metrics: [{ id: 'm1', label: 'RPS', value: '12 000', tone: 'warn' }, { id: 'm2', label: 'p95', value: '340 ms', tone: 'warn' }, { id: 'm3', label: 'Pods', value: '4 → 12', tone: 'info' }],
    callouts: [{ id: 'k1', kind: 'insight', text: 'Autoscale (HPA) đưa CPU Order service từ 88% về 62% trong ~2 phút.' }],
    focusIds: [id('lb'), id('order')] },
  { id: 's3', title: 'Tấn công DDoS bị chặn ở biên', tag: { text: 'Attack', tone: 'bad' }, durationMs: 7000,
    explanation: 'Botnet bắn hàng trăm nghìn gói SYN/HTTP. NGFW và WAF lọc ngay tại DMZ, SIEM phát cảnh báo; lưu lượng thật vẫn đi qua.',
    camera: camS(560, 470, .75),
    flows: [
      fl(['bot_isp', 'isp_fw'], 'error', { intervalMs: 150, speed: 1.8, onArrival: 'fail', arrivalText: 'DROP', label: 'SYN flood' }),
      fl(['u_cdn', 'cdn_isp', 'isp_fw', 'fw_waf', 'waf_lb'], 'request', { intervalMs: 700 }),
      fl(['fw_siem'], 'push', { intervalMs: 500, label: 'alert' }),
    ],
    changes: [ch('bot_isp', 'line', 'error'), ch('bot_isp', 'edgeWidth', 5), ch('bot_isp', 'opacity', 1),
      ch('fw', 'state', 'hot'), ch('fw', 'effect', 'alert'), ch('fw', 'sublabel', 'Chặn 480k pps'), ch('siem', 'state', 'hot', 1200), ch('siem', 'effect', 'alert', 1200),
      ch('isp', 'meter', 91), ch('lb', 'meter', 40), ch('lb', 'state', 'normal')],
    metrics: [{ id: 'm1', label: 'Gói bị chặn', value: '480k pps', tone: 'bad' }, { id: 'm2', label: 'Lưu lượng hợp lệ', value: '100%', tone: 'good' }],
    callouts: [{ id: 'k2', kind: 'warning', text: 'Đường uplink ISP đạt 91% — cần bật scrubbing của nhà mạng nếu kéo dài.' }],
    annotations: [{ id: 'a1', anchorId: id('fw'), text: 'Rate-limit + SYN cookies', tone: 'bad' }],
    focusIds: [id('fw'), id('waf'), id('attacker')] },
  { id: 's4', title: 'Sự cố: DB primary sập', tag: { text: 'Incident', tone: 'bad' }, durationMs: 7000,
    explanation: 'Ổ đĩa của PostgreSQL primary lỗi. Ghi đơn hàng thất bại, Order service trả 503; Monitoring báo động.',
    camera: camS(1250, 650, .7),
    flows: [
      fl(['gw_order'], 'request', { intervalMs: 600 }),
      fl(['order_db'], 'error', { intervalMs: 500, onArrival: 'fail', arrivalText: '503', label: 'INSERT' }),
      fl(['core_mon'], 'push', { intervalMs: 600, label: 'DBDown' }),
    ],
    changes: [ch('dbp', 'state', 'down'), ch('dbp', 'effect', 'alert'), ch('dbp', 'meter', null), ch('db_repl', 'line', 'cut'), ch('db_dr', 'line', 'cut'),
      ch('order_db', 'line', 'error'), ch('order', 'state', 'hot'), ch('mon', 'effect', 'alert'), ch('mon', 'state', 'hot')],
    metrics: [{ id: 'm1', label: 'Lỗi', value: '38%', tone: 'bad' }, { id: 'm2', label: 'Ghi DB', value: '0 / s', tone: 'bad' }],
    focusIds: [id('dbp'), id('order')] },
  { id: 's5', title: 'Failover sang DR Singapore', tag: { text: 'Failover', tone: 'info' }, durationMs: 8000,
    explanation: 'Patroni thăng cấp DB standby ở Singapore thành primary. Order service đổi kết nối; lưu lượng ghi đi qua đường replication; K8s standby được làm ấm.',
    camera: camS(1750, 470, .5),
    flows: [
      fl(['order_db'], 'empty', { intervalMs: 900 }),
      fl(['gw_order'], 'request', { intervalMs: 500 }),
      fl(['db_dr'], 'write', { startMs: 2000, intervalMs: 400, label: 'writes → DR', onArrival: 'success' }),
      fl(['dr_link'], 'heartbeat', { startMs: 3000, intervalMs: 900 }),
    ],
    changes: [ch('dr_db', 'state', 'starting'), ch('dr_db', 'label', 'DB primary (DR)', 2000), ch('dr_db', 'state', 'normal', 2500), ch('dr_db', 'meter', 55, 2500), ch('dr_db', 'effect', 'pulse', 2500),
      ch('db_dr', 'line', 'normal', 2000), ch('db_dr', 'edgeLabel', 'writes', 2000), ch('db_dr', 'edgeColor', '#1e9e8a', 2000),
      ch('dr_app', 'opacity', 1, 3000), ch('dr_app', 'sublabel', 'Đã scale · 6 node', 3500),
      ch('order', 'state', 'normal', 2500), ch('order_db', 'line', 'off', 2000), ch('mon', 'state', 'normal', 5000), ch('mon', 'effect', 'pulse', 5000)],
    metrics: [{ id: 'm1', label: 'RTO', value: '48 s', tone: 'good' }, { id: 'm2', label: 'RPO', value: '< 1 s', tone: 'good' }, { id: 'm3', label: 'Lỗi', value: '0.3%', tone: 'warn' }],
    callouts: [{ id: 'k3', kind: 'tip', text: 'Diễn tập failover hằng quý để giữ RTO dưới 1 phút.' }],
    focusIds: [id('dr_db'), id('dr_app')] },
  { id: 's6', title: 'Chi nhánh truy cập qua SD-WAN', tag: { text: 'Branch', tone: 'neutral' }, durationMs: 6000,
    explanation: 'Nhân viên Hà Nội dùng Wi-Fi → Access Switch → SD-WAN Edge → đường hầm IPsec tới VPN Concentrator rồi vào Core Switch.',
    camera: camS(700, 950, .7),
    flows: [fl(['b_u_ap', 'b_ap_sw', 'b_sw_rt', 'b_vpn', 'vpn_core', 'core_gw'], 'request', { carrier: 'doc', intervalMs: 900, label: 'ERP', onArrival: 'reply', replyLabel: '200 · 32 ms' })],
    changes: [ch('b_vpn', 'edgeWidth', 4), ch('b_rt', 'meter', 30)],
    metrics: [{ id: 'm1', label: 'Tunnel', value: 'UP · 2 đường', tone: 'good' }, { id: 'm2', label: 'Latency', value: '18 ms', tone: 'good' }],
    focusIds: [id('b_rt'), id('vpn')] },
];
const simulation: Simulation = { version: 1, name: 'Một ngày vận hành', steps, autoAdvance: true, loop: false, appear: 'pop', focusColor: '#2f80d0' };

page.timeline = timeline;
page.simulation = simulation;
page.viewport = { x: 1200, y: 600, zoom: .42 };

const doc = createDocument('Hệ thống mạng doanh nghiệp');
doc.pages = [page];
(doc as any).activePageId = page.id;
const json = toJson(doc);

/* validate with the app's own reader */
const r = fromJson(json);
const p = r.doc.pages[0];
const integrity = checkIntegrity(r.doc);
console.log('warnings', r.warnings.length ? r.warnings : 'none', '| integrity', integrity.length ? integrity : 'ok');
console.log('nodes', p.nodes.length, 'edges', p.edges.length, 'timeline tracks', p.timeline?.tracks.length, '/', tracks.length,
  'sim steps', p.simulation?.steps.length, '/', steps.length);
const lost = steps.map((s, i) => {
  const q = p.simulation!.steps[i];
  return `${s.id}: changes ${q.changes?.length ?? 0}/${s.changes?.length ?? 0} flows ${q.flows?.length ?? 0}/${s.flows?.length ?? 0}`;
});
console.log(lost.join('\n'));
console.log('effects', p.nodes.filter((n) => n.style.effect).length);
writeFileSync(process.argv[process.argv.length - 1], json);
