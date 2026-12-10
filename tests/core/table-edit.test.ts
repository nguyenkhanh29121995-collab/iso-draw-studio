import { describe, expect, it } from 'vitest';
import { editColumn, parseCell } from '../../src/core/tableEdit';

describe('editing a table row on the canvas', () => {
  it('reads "name type", quoted names and a name alone', () => {
    expect(parseCell('email varchar(120)')).toEqual({ name: 'email', type: 'varchar(120)' });
    expect(parseCell('  amount  double precision ')).toEqual({ name: 'amount', type: 'double precision' });
    expect(parseCell('"full name" text')).toEqual({ name: 'full name', type: 'text' });
    expect(parseCell('only_name')).toEqual({ name: 'only_name', type: undefined });
    expect(parseCell('   ')).toBeUndefined();
  });
  it('renames a document field and its children, keeps the type when none is typed', () => {
    const cols = [{ name: '_id', type: 'objectId' }, { name: 'address', type: 'object' }, { name: 'address.city', type: 'string' }, { name: 'address.geo.lat', type: 'double' }];
    expect(editColumn(cols, 'address', 'addr')!.map((c) => `${c.name}:${c.type}`)).toEqual(['_id:objectId', 'addr:object', 'addr.city:string', 'addr.geo.lat:double']);
    // a nested field keeps its parent path; only the last part is typed
    expect(editColumn(cols, 'address.city', 'town varchar(80)')![2]).toEqual({ name: 'address.town', type: 'varchar(80)' });
    // a name already taken is refused
    expect(editColumn(cols, 'address', '_id')).toBeUndefined();
  });
});
