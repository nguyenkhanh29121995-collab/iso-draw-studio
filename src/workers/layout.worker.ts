/// <reference lib="webworker" />
/** Heavy layout runs off the UI thread. */
import { runLayout, type LBox, type LLink, type LayoutOptions } from '../core/layout';

self.onmessage = (ev: MessageEvent<{ boxes: LBox[]; links: LLink[]; opts: LayoutOptions }>) => {
  const { boxes, links, opts } = ev.data;
  (self as unknown as Worker).postMessage([...runLayout(boxes, links, opts)]);
};
