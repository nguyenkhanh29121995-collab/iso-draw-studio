/** Admin → Appearance → Your organisation (v1.22): logo, browser-tab icon, main button colour, a note on
 *  the sign-in dialog and links to the terms of use / privacy notice. Saved with "Save changes". */
import { useState } from 'react';
import { t } from '../../i18n';
import type * as C from '../../state/cloudAdmin';
import { brandColorCss } from '../../state/config';
import { Icon } from '../Icon';
import { SubSec } from './AdminUsers';
import { fmtBytes } from './shared';

const LOGO_MAX = 160_000, FAVICON_MAX = 60_000;
const TYPES = 'image/png,image/jpeg,image/webp,image/gif,image/svg+xml';

/** A picture file → a data: URL; big raster pictures are scaled down to fit the limit. */
async function pictureUrl(file: File, max: number, box: number): Promise<string> {
  const raw = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = () => rej(r.error); r.readAsDataURL(file); });
  if (raw.length <= max || file.type === 'image/svg+xml') return raw;
  const img = new Image(); img.src = raw; await img.decode();
  const k = Math.min(1, box / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * k); c.height = Math.round(img.height * k);
  c.getContext('2d')!.drawImage(img, 0, 0, c.width, c.height);
  for (const q of [0.92, 0.8, 0.65]) { const out = c.toDataURL('image/webp', q); if (out.length <= max) return out; }
  return c.toDataURL('image/png');
}

function PicturePick({ label, value, max, box, onChange, hint }: { label: string; value: string; max: number; box: number; onChange(v: string): void; hint: string }) {
  const [err, setErr] = useState('');
  return (
    <div className="afield"><span>{label}</span>
      <div className="pic-pick">
        <span className="pic-preview">{value ? <img src={value} alt="" /> : <Icon name="square" size={20} />}</span>
        <label className="btn sm"><Icon name="upload" size={13} /> {value ? t('Replace…') : t('Choose a picture…')}
          <input type="file" accept={TYPES} hidden onChange={async (e) => {
            const f = e.target.files?.[0]; e.target.value = ''; setErr('');
            if (!f) return;
            try { const url = await pictureUrl(f, max, box); if (url.length > max) { setErr(t('The picture is too large ({size}) — at most {max}.', { size: fmtBytes(url.length), max: fmtBytes(max) })); return; } onChange(url); }
            catch { setErr(t('This file could not be read as a picture.')); }
          }} /></label>
        {value && <button type="button" className="btn sm" onClick={() => onChange('')}>{t('Remove')}</button>}
      </div>
      <small className="muted">{hint}</small>
      {err && <small className="err-text">{err}</small>}
    </div>
  );
}

export function BrandingFields({ form, patch }: { form: C.AdminSettings; patch(fn: (n: C.AdminSettings) => void): void }) {
  const b = form.branding;
  const css = brandColorCss(b.color);
  const ink = /--brand-ink: (#[0-9a-f]+)/.exec(css)?.[1];
  return (
    <SubSec title={t('Your organisation')} hint={t('Logo, tab icon, the colour of the main buttons, and what the sign-in dialog says.')}>
      <PicturePick label={t('Logo')} value={b.logo} max={LOGO_MAX} box={320} onChange={(v) => patch((n) => { n.branding.logo = v; })}
        hint={t('Top bar and sign-in dialog. SVG or PNG with a transparent background looks best.')} />
      <PicturePick label={t('Browser tab icon')} value={b.favicon} max={FAVICON_MAX} box={64} onChange={(v) => patch((n) => { n.branding.favicon = v; })}
        hint={t('A square picture, e.g. 64×64 PNG or an SVG.')} />
      <div className="afield"><span>{t('Main button colour')}</span>
        <div className="acts">
          <input type="color" value={b.color || '#b9e08d'} aria-label={t('Main button colour')} onChange={(e) => patch((n) => { n.branding.color = e.target.value; })} />
          <input className="mono color-hex" value={b.color} placeholder="#b9e08d" maxLength={7} onChange={(e) => patch((n) => { n.branding.color = e.target.value.trim(); })} />
          {b.color && <button type="button" className="btn sm" onClick={() => patch((n) => { n.branding.color = ''; })}>{t('Default')}</button>}
          {css && <span className="brand-sample" style={{ background: b.color, color: ink }}>{t('Present')}</span>}
        </div>
        <small className="muted">{t('Text on the buttons turns black or white by itself so it stays readable.')}</small>
      </div>
      <label className="afield span2"><span>{t('Note on the sign-in dialog')}</span>
        <input value={b.signInNote} maxLength={300} placeholder={t('e.g. Use your bank e-mail. Help: ext. 1234')} onChange={(e) => patch((n) => { n.branding.signInNote = e.target.value; })} /></label>
      <label className="afield"><span>{t('Terms of use (https://…)')}</span>
        <input value={b.termsUrl} placeholder="https://intranet.company.com/terms" onChange={(e) => patch((n) => { n.branding.termsUrl = e.target.value; })} /></label>
      <label className="afield"><span>{t('Privacy notice (https://…)')}</span>
        <input value={b.privacyUrl} placeholder="https://intranet.company.com/privacy" onChange={(e) => patch((n) => { n.branding.privacyUrl = e.target.value; })} /></label>
    </SubSec>
  );
}
