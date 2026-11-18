import { describe, expect, it } from '@jest/globals';
import { leaksContactDetails } from './contact-leak';

describe('leaksContactDetails (FR-MSG-07)', () => {
  it.each([
    'call me on +256 772 123 456',
    '0772-123-456 is my number',
    'email me at john.doe@gmail.com',
    'john [at] gmail [dot] com',
    'see www.example.com/deal',
    'https://wa.me/256772123456',
    'add me on WeChat: sino_trader',
    '加我微信：abc123',
  ])('flags %s', (t) => expect(leaksContactDetails(t)).toBe(true));

  it.each([
    'Can you do 500 pieces at 12.50 each?',
    'The order is SL-20261118-001, total 1,250,000 UGX',
    'Delivery in 14 days',
    'Thanks, I will send photos tomorrow',
    '',
  ])('leaves %s alone', (t) => expect(leaksContactDetails(t)).toBe(false));
});
