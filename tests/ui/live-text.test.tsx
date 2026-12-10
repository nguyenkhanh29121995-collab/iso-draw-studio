// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, test } from 'vitest';
import { LiveText } from '../../src/ui/controls';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('someone else typing before the caret moves it along; my own typing is left alone', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  let remote: (v: string) => void = () => undefined;
  // like the inspector: the box shows the document value, and each keystroke updates the document
  function Field() {
    const [value, setValue] = useState('Payment Service');
    remote = setValue;
    return <LiveText value={value} onText={setValue} ariaLabel="Title" />;
  }
  try {
    await act(async () => root.render(<Field />));
    const box = host.querySelector('input')!;
    box.focus();
    box.setSelectionRange(7, 7); // after "Payment"
    await act(async () => remote('API Payment Service')); // a co-editor typed "API " at the start
    expect(box.value).toBe('API Payment Service');
    expect([box.selectionStart, box.selectionEnd]).toEqual([11, 11]);
    await act(async () => remote('API Payment Service v2')); // …and " v2" after the caret: it stays
    expect(box.selectionStart).toBe(11);
    // my own keystroke: the box already shows it, the caret is not touched
    const setNative = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setNative.call(box, 'APIX Payment Service v2'); box.setSelectionRange(4, 4);
    await act(async () => { box.dispatchEvent(new Event('input', { bubbles: true })); });
    expect(box.value).toBe('APIX Payment Service v2');
    expect(box.selectionStart).toBe(4);
  } finally {
    await act(async () => root.unmount()); host.remove();
  }
});
