import { expect, test } from 'vitest';
import { visualParents, stackedElevations } from '../../src/core/stacking';
import type { DiagramNode } from '../../src/core/types';
const node = (id: string, x: number, y: number, width: number, height: number, parentId?: string) => ({id, kind:'shape', type:'box', parentId, transform:{x,y,width,height,z:0,depth:10,rotation:0}} as DiagramNode);
test('imported flat shapes stack without changing project hierarchy', () => {
 const a=node('a',0,0,300,200), b=node('b',20,20,100,60), c=node('c',40,30,20,20), d=node('d',180,20,100,60);
 const nodes=[a,b,c,d], parents=visualParents(nodes);
 expect([...parents]).toEqual([['b','a'],['c','b'],['d','a']]);
 expect([...stackedElevations(nodes,parents,()=>10)]).toEqual([['a',0],['b',11],['c',22],['d',11]]);
 expect(b.parentId).toBeUndefined(); expect(b.transform.z).toBe(0);
});
test('partial overlap and equal sizes follow paint order; touching edges do not stack',()=>{
 const a=node('a',0,0,100,100), b=node('b',80,0,100,100), c=node('c',180,0,100,100);
 expect([...visualParents([a,b,c])]).toEqual([['b','a']]);
});
test('explicit hierarchy is retained',()=>{
 const a=node('a',0,0,300,200), b=node('b',20,20,100,60,'a');
 expect(visualParents([a,b]).get('b')).toBe('a');
});
