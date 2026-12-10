// @vitest-environment jsdom
import { expect, test } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { fromVsdx } from '../../src/core/io/visio';

test('VSDX page imports editable shapes and Visio connectors', () => {
  const packageBytes = zipSync({
    'visio/pages/pages.xml': strToU8('<Pages><Page ID="1" Name="Flow"/></Pages>'),
    'visio/pages/page1.xml': strToU8(`<PageContents><PageSheet><Cell N="PageHeight" V="11"/></PageSheet><Shapes>
      <Shape ID="1"><Cell N="PinX" V="2"/><Cell N="PinY" V="8"/><Cell N="Width" V="1"/><Cell N="Height" V=".6"/><Text>Start</Text></Shape>
      <Shape ID="2"><Cell N="PinX" V="5"/><Cell N="PinY" V="8"/><Cell N="Width" V="1"/><Cell N="Height" V=".6"/><Text>Finish</Text></Shape>
      <Shape ID="3" OneD="1"><XForm1D/><Text>Next</Text></Shape></Shapes>
      <Connects><Connect FromSheet="3" ToSheet="2" FromCell="EndX"/><Connect FromSheet="3" ToSheet="1" FromCell="BeginX"/></Connects></PageContents>`)
  });
  const [page] = fromVsdx(packageBytes);
  expect(page.name).toBe('Flow');
  expect(page.nodes.map((node) => node.text.title)).toEqual(['Start', 'Finish']);
  expect(page.nodes[0].transform.x).toBe(144);
  expect(page.nodes[0].transform.y).toBeCloseTo(259.2);
  expect(page.edges).toHaveLength(1);
  expect(page.edges[0].label).toBe('Next');
  expect(page.edges[0].source.nodeId).toBe(page.nodes[0].id);
});
