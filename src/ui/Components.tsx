import { Select } from './Select';
import { t } from '../i18n';
import { useState } from 'react';
import { appearance, applyAppearance, removeToken, updateMaster, type ComponentMaster, type Token } from '../core/components';
import { FONTS } from '../core/fonts';
import { command, editDoc } from '../core/history';
import { uid } from '../core/model';
import { updateNodes } from '../core/ops';
import type { DiagramNode } from '../core/types';
import { useEditor } from '../state/store';
import { Section } from './controls';

const editor = useEditor.getState;
const kinds = ['fill', 'font', 'elevation'] as const;

export function Components({ node }: { node?: DiagramNode }) {
  const doc = useEditor((s) => s.doc);
  const readOnly = useEditor((s) => s.readOnly);
  const [name, setName] = useState('');
  const masters = doc.components ?? [];
  const tokens = doc.tokens ?? [];
  const master = masters.find((item) => item.id === node?.componentId);
  const saveMaster = (next: ComponentMaster) => {
    if (!node) return;
    const { pageId } = editor();
    editor().run(command('Save component master', (current) => {
      const linked = updateNodes(pageId, [node.id], (item) => { item.componentId = next.id; }).apply(current);
      return editDoc(linked, (draft) => updateMaster(draft, next));
    }));
  };
  const editNode = (fn: (item: DiagramNode) => void) => {
    if (node) editor().run(updateNodes(editor().pageId, [node.id], fn, 'Component instance'));
  };
  const saveToken = (token: Token) => editor().run(command('Save design token', (current) => editDoc(current, (draft) => {
    draft.tokens = draft.tokens?.some((item) => item.id === token.id)
      ? draft.tokens.map((item) => item.id === token.id ? token : item)
      : [...(draft.tokens ?? []), token];
  })));
  const deleteToken = (token: Token) => editor().run(command(`Delete ${token.name} token`, (current) => editDoc(current, (draft) => removeToken(draft, token.id))));

  return <>
    <Section title={t('Reusable components')}>
      <p className="muted small">{t('Shape type, style, typography and elevation are linked. Instance text and position stay editable.')}</p>
      {node?.kind === 'shape' ? <>
        <label className="field"><span>{t('Component master')}</span><Select disabled={readOnly} value={master?.id ?? ''} onChange={(e) => {
          const next = masters.find((item) => item.id === e.target.value);
          editNode((item) => { item.componentId = next?.id; if (next) applyAppearance(item, next.appearance); });
        }}><option value="">{t('Independent shape')}</option>{masters.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>
        {master && <div className="acts">
          <button type="button" className="btn" disabled={readOnly} onClick={() => saveMaster({ ...master, appearance: appearance(node) })}>{t('Publish style to master')}</button>
          <button type="button" className="btn" disabled={readOnly} onClick={() => editNode((item) => applyAppearance(item, master.appearance))}>{t('Reset overrides')}</button>
        </div>}
        <label className="field"><span>{t('New component name')}</span><input value={name} onChange={(e) => setName(e.target.value)} /></label>
        <button type="button" className="btn" disabled={readOnly || !name.trim()} onClick={() => { saveMaster({ id: uid('component-'), name: name.trim(), appearance: appearance(node) }); setName(''); }}>{t('Create component from shape')}</button>
      </> : <p className="muted">{t('Select a basic shape to link or create a component.')}</p>}
    </Section>
    <Section title={t('Design tokens')}>
      {kinds.map((kind) => <div className="card token-card" key={kind}>
        <strong>{t({ fill: 'Fill colour', font: 'Font family', elevation: 'Elevation' }[kind])}</strong>
        {node && <label className="field"><span>{t({ fill: 'Linked fill token', font: 'Linked font token', elevation: 'Linked elevation token' }[kind])}</span><Select disabled={readOnly} value={node.tokenLinks?.[kind] ?? ''} onChange={(e) => {
          const id = e.target.value;
          editNode((item) => { item.tokenLinks = { ...item.tokenLinks, [kind]: id || undefined }; });
        }}><option value="">{t('Local value')}</option>{tokens.filter((item) => item.kind === kind).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}</Select></label>}
        {tokens.filter((item) => item.kind === kind).map((token) => <div className="token-row" key={token.id}>
          <input aria-label={`${kind} token name`} readOnly={readOnly} defaultValue={token.name} onBlur={(e) => {
            const name = e.target.value.trim();
            if (name && name !== token.name) saveToken({ ...token, name });
          }} />
          {token.kind === 'fill' ? <input aria-label={token.name} disabled={readOnly} type="color" value={token.value} onChange={(e) => saveToken({ ...token, value: e.target.value })} />
            : token.kind === 'font' ? <Select aria-label={token.name} disabled={readOnly} value={token.value} onChange={(e) => saveToken({ ...token, value: e.target.value })}>{FONTS.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</Select>
            : <input aria-label={token.name} readOnly={readOnly} type="number" min={0} max={1000} defaultValue={token.value} onBlur={(e) => {
              const value = e.target.valueAsNumber;
              if (Number.isFinite(value) && value >= 0 && value <= 1000 && value !== token.value) saveToken({ id: token.id, name: token.name, kind: "elevation", value });
            }} />}
          <button type="button" className="ib danger" aria-label={t('Delete token {name}', { name: token.name })} title={t('Delete token {name}', { name: token.name })} disabled={readOnly} onClick={() => deleteToken(token)}>×</button>
        </div>)}
        <button type="button" className="btn" disabled={readOnly} onClick={() => {
          const common = { id: uid('token-'), name: `${kind} ${tokens.filter((item) => item.kind === kind).length + 1}` };
          if (kind === 'elevation') saveToken({ ...common, kind, value: 0 });
          else saveToken({ ...common, kind, value: kind === 'fill' ? '#b9e08d' : 'default' });
        }}>{t({ fill: 'Add fill token', font: 'Add font token', elevation: 'Add elevation token' }[kind])}</button>
      </div>)}
    </Section>
  </>;
}
