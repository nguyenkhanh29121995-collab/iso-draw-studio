import { expect, test } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { TEMPLATES } from '../src/core/templates';
import { createDocument } from '../src/core/model';
import { pageToSvg } from '../src/core/io/svg';

// Real stylesheet and template SVGs; isolated layout regression (no admin API required).
test('admin template thumbnails fit and stay centered in light and dark themes', async ({ page }) => {
  const css = readFileSync('src/styles/app.css', 'utf8').replace(/@import '\.\/(.*?)';/g, (_, path: string) => readFileSync('src/styles/' + path, 'utf8'));
  const doc = createDocument('Preview regression');
  const previews = TEMPLATES.map(t => ({ name: t.name, url: 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(pageToSvg(t.build(), doc, { transparent: true, padding: 14 }).svg) }));
  await page.setContent(`<style>${css}</style><div data-theme="light" id="fixture" style="width:360px"><div class="shp-ov-kids" style="padding-left:8px">${previews.map(x => `<div class="shp-ov-row kid"><span class="shp-ov-name"><span class="shp-ov-ico admin-template-preview admin-template-mini"><img src="${x.url}"><i class="dot-on"></i></span><span class="admin-template-name">${x.name}</span></span><span class="tri"><button>Inherit</button><button>On</button><button>Off</button></span></div>`).join('')}</div><div class="tsw-kids">${previews.map(x => `<label class="tsw-kid"><span class="tsw-thumb admin-template-preview"><img src="${x.url}"></span><span class="tsw-name">${x.name}</span></label>`).join('')}</div></div>`);
  for (const theme of ['light', 'dark']) {
    await page.locator('#fixture').evaluate((el, value) => el.setAttribute('data-theme', value), theme);
    await page.locator('.admin-template-mini').first().hover();
    const errors = await page.locator('.admin-template-preview').evaluateAll(async els => {
      const errors: string[] = [];
      for (const el of els) {
        const img = el.querySelector('img')!; await img.decode();
        const box = el.getBoundingClientRect(), r = img.getBoundingClientRect(), style = getComputedStyle(img);
        if (style.objectFit !== 'contain' || style.transform !== 'none' || r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom || Math.abs((r.left+r.right-box.left-box.right)/2)>1 || Math.abs((r.top+r.bottom-box.top-box.bottom)/2)>1) errors.push('image fit');
        const dot = el.querySelector('i')?.getBoundingClientRect();
        if (dot && (dot.right > box.right || dot.bottom > box.bottom)) errors.push('status dot');
      }
      return errors;
    });
    expect(errors).toEqual([]);
  }
});
