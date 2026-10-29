import { cleanLanes, laneOf, partnerCovers } from './lanes';

describe('lane matching', () => {
  const partner = { lanes: ['CN-KE', 'CN-UG'], modes: ['AIR', 'SEA'] };

  it('builds a lane from two country codes', () => {
    expect(laneOf('cn', 'ke')).toBe('CN-KE');
  });
  it('shows a request on a lane the partner serves', () => {
    expect(partnerCovers(partner, { originCountry: 'CN', destinationCountry: 'KE' })).toBe(true);
    expect(partnerCovers(partner, { originCountry: 'CN', destinationCountry: 'UG', mode: 'SEA' })).toBe(true);
  });
  it('hides a request on another lane, or in the opposite direction', () => {
    expect(partnerCovers(partner, { originCountry: 'CN', destinationCountry: 'TZ' })).toBe(false);
    expect(partnerCovers(partner, { originCountry: 'KE', destinationCountry: 'CN' })).toBe(false);
  });
  it('hides a request for a way of moving goods the partner does not offer', () => {
    expect(partnerCovers(partner, { originCountry: 'CN', destinationCountry: 'KE', mode: 'ROAD' })).toBe(false);
  });
  it('treats a partner with no modes listed as doing any, and a request with no mode as open to all', () => {
    expect(partnerCovers({ lanes: ['CN-KE'], modes: [] }, { originCountry: 'CN', destinationCountry: 'KE', mode: 'ROAD' })).toBe(true);
    expect(partnerCovers(partner, { originCountry: 'CN', destinationCountry: 'KE', mode: null })).toBe(true);
  });
  it('shows nothing to a partner with no lanes', () => {
    expect(partnerCovers({ lanes: [], modes: [] }, { originCountry: 'CN', destinationCountry: 'KE' })).toBe(false);
  });
  it('cleans entered lanes: trimmed, upper-cased, de-duplicated, junk dropped', () => {
    expect(cleanLanes([' cn-ke ', 'CN-KE', 'China-Kenya', 'cn-ug', '', 'CN-K'])).toEqual(['CN-KE', 'CN-UG']);
    expect(cleanLanes(undefined)).toEqual([]);
  });
});
