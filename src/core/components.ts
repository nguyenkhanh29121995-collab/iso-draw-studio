import type { DiagramDocument, DiagramNode } from './types';

export type Appearance = Pick<DiagramNode, 'type' | 'style' | 'textStyle' | 'icon'> & { elevation: number };
export interface ComponentMaster { id: string; name: string; appearance: Appearance }
export type Token = { id: string; name: string } & (
  | { kind: 'fill' | 'font'; value: string }
  | { kind: 'elevation'; value: number }
);
export type TokenLinks = Partial<Record<Token['kind'], string>>;

export function appearance(node: DiagramNode): Appearance {
  return { type: node.type, style: node.style, textStyle: node.textStyle, icon: node.icon, elevation: node.transform.z };
}
export function applyAppearance(n: DiagramNode, value: Appearance) {
  n.type = value.type;
  n.style = { ...value.style };
  n.textStyle = { ...value.textStyle };
  n.icon = value.icon;
  n.transform = { ...n.transform, z: value.elevation };
}

function propagate<T extends object>(instance: T, previous: T, next: T): T {
  const result = { ...instance };
  for (const key of new Set([...Object.keys(previous), ...Object.keys(next)]) as Set<keyof T>) {
    if (Object.is(instance[key], previous[key])) {
      if (Object.hasOwn(next, key)) result[key] = next[key];
      else delete result[key];
    }
  }
  return result;
}

export function updateMaster(doc: DiagramDocument, next: ComponentMaster) {
  const previous = doc.components?.find((item) => item.id === next.id);
  doc.components = [...(doc.components ?? []).filter((item) => item.id !== next.id), next];
  if (!previous) return;
  const a = previous.appearance, b = next.appearance;
  doc.pages = doc.pages.map((page) => {
    if (!page.nodes.some((node) => node.componentId === next.id)) return page;
    const nodes = page.nodes.map((node) => {
      if (node.componentId !== next.id) return node;
      const current = appearance(node);
      const copy = { ...node };
      applyAppearance(copy, { ...propagate(current, a, b), style: propagate(current.style, a.style, b.style), textStyle: propagate(current.textStyle, a.textStyle, b.textStyle) });
      return copy;
    });
    return { ...page, nodes };
  });
}

export function applyTokens(node: DiagramNode, tokens: Map<string, Token>) {
  if (!node.tokenLinks) return node;
  const fill = tokens.get(node.tokenLinks.fill ?? ''), font = tokens.get(node.tokenLinks.font ?? ''), elevation = tokens.get(node.tokenLinks.elevation ?? '');
  return {
    ...node,
    style: fill?.kind === 'fill' ? { ...node.style, fill: fill.value, fillEnabled: true } : node.style,
    textStyle: font?.kind === 'font' ? { ...node.textStyle, fontFamily: font.value } : node.textStyle,
    transform: elevation?.kind === 'elevation' ? { ...node.transform, z: elevation.value } : node.transform
  };
}

/** Remove a token while freezing its resolved appearance on linked shapes. */
export function removeToken(doc: DiagramDocument, id: string) {
  const token = doc.tokens?.find((item) => item.id === id);
  if (!token) return;
  const map = new Map((doc.tokens ?? []).map((item) => [item.id, item]));
  doc.pages = doc.pages.map((page) => ({ ...page, nodes: page.nodes.map((node) => {
    if (node.tokenLinks?.[token.kind] !== id) return node;
    const resolved = applyTokens(node, map);
    const links = { ...node.tokenLinks };
    delete links[token.kind];
    return { ...resolved, tokenLinks: Object.keys(links).length ? links : undefined };
  }) }));
  doc.tokens = doc.tokens?.filter((item) => item.id !== id);
}
