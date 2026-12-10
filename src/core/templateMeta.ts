/** v1.36 — the templates' names, descriptions, categories and icons, without what builds them.
 *  The app needs this list at start (permissions, the admin catalogue, the template picker); the
 *  builders (core/templates.ts, with the showcase and the text importers it uses) are downloaded only
 *  when a template is used. tests/core/template-meta.test.ts checks it matches TEMPLATES. */
export interface TemplateMeta { id: string; name: string; description: string; category: 'architecture' | 'flowchart' | 'general'; icons: string[] }

export const TEMPLATE_META: TemplateMeta[] = [
  { id: "architecture", name: "System Architecture", category: "architecture", icons: ["gateway","box","database","queue"],
    description: "E-commerce platform: clients, API gateway, microservices, data, async workers, platform services." },
  { id: "flowchart", name: "Basic Flowchart", category: "flowchart", icons: ["play","doc","branch","text"],
    description: "Login flow with start/end, input, process, decision and error document." },
  { id: "scaling", name: "Horizontal Scaling", category: "architecture", icons: ["users","globe","server","database"],
    description: "Users → load balancer → server pool with one server down (isometric showcase)." },
  { id: "sim-overload", name: "Simulation · Overload and scaling", category: "architecture", icons: ["users","server","database","pulse"],
    description: "Traffic grows until one server is overloaded, a second one is added, the primary fails over. Six steps, editable." },
  { id: "sim-cache", name: "Simulation · Cache and database", category: "architecture", icons: ["users","layers","database","pulse"],
    description: "Cache misses and hits, read-through, a write that invalidates, TTL expiry, one user's request and a failed read. Eight steps, editable." },
  { id: "sim-ring-queue", name: "Simulation · Hash ring and queue", category: "architecture", icons: ["server","queue","worker","pulse"],
    description: "Keys on a hash ring, a node joins and takes over a slice, a queue fed by producers and drained by workers, a poison message and polling vs push. Seven steps, editable." },
  { id: "swimlane", name: "Swimlane Process", category: "flowchart", icons: ["lane","cart","box","mail"],
    description: "Order fulfilment across Customer, Shop and Warehouse lanes." },
  { id: "network", name: "Office Network", category: "architecture", icons: ["shield","router","switch","wifi"],
    description: "Internet, firewall, router, switch, Wi-Fi and devices." },
  { id: "org", name: "Org Chart", category: "general", icons: ["user","users","branch","layers"],
    description: "CEO, three department heads and teams (tree layout)." },
  { id: "erd", name: "Database ERD", category: "general", icons: ["table","key","database","branch"],
    description: "Tables, primary keys and foreign keys generated from SQL." },
  { id: "studio-showcase", name: "Loan Origination Studio", category: "general", icons: ["chart","shield","network","play"],
    description: "A complete 3-page design: executive journey, underwriting decisions, system architecture, tokens, components, data and timeline." },
  { id: "timeline-journey", name: "Loan Journey Timeline", category: "general", icons: ["play","branch","card","chart"],
    description: "Five milestones from application to disbursement, with a playable reveal timeline." },
  { id: "kubernetes", name: "Kubernetes Deployment", category: "architecture", icons: ["gateway","network","container","key"],
    description: "Ingress → Services → Deployments with ConfigMap/Secret, grouped in a namespace." },
  { id: "cicd", name: "CI/CD Pipeline", category: "architecture", icons: ["cicd","box","cloud","chart"],
    description: "Git push → build & test → image registry → staging → production with monitoring loop." },
  { id: "subprocess", name: "Process with sub-processes", category: "flowchart", icons: ["layers","branch","link","play"],
    description: "Order to cash on 4 linked pages: an overview whose big steps are sub-process blocks, each opening its own detailed page." },
  { id: "blank", name: "Blank page", category: "general", icons: ["frame"],
    description: "Start from an empty canvas." },
];
