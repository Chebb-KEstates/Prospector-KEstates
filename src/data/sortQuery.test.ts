import { sortQuery } from './api';

describe('list queries keep their sort direction', () => {
  it('sends a descending sort explicitly (a bare false would be dropped from the URL)', () => {
    expect(sortQuery({ sortKey: 'owner', asc: false, page: 0 })).toEqual({ sortKey: 'owner', asc: 'false', page: 0 });
  });
  it('leaves ascending and unsorted queries as they are', () => {
    expect(sortQuery({ sortKey: 'owner', asc: true })).toEqual({ sortKey: 'owner', asc: true });
    expect(sortQuery({ search: 'x' })).toEqual({ search: 'x' });
  });
});
