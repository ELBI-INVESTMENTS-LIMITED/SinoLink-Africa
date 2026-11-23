// Pure rules for turning domain events into user notifications (FR-NOT): who is told, in which category, and what
// it says in each language. No framework imports, so wording and routing are unit-tested without a database.
import { Locale } from './templates';

export type Category = 'ORDERS' | 'PAYMENTS' | 'QUOTES' | 'MESSAGES' | 'ACCOUNT';
export type Channel = 'EMAIL' | 'SMS' | 'PUSH';
export type Audience = 'BUYER' | 'PROVIDER' | 'USER';

export interface Recipient {
  userId: string;
  audience: Audience;
}

interface Rule {
  category: Category;
  recipients: (p: any) => Recipient[];
  copy: Partial<Record<Audience, Record<Locale, { title: string; body: string }>>>;
}

const both = (p: any): Recipient[] => [{ userId: p.buyerId, audience: 'BUYER' }, { userId: p.providerId, audience: 'PROVIDER' }];
const buyer = (p: any): Recipient[] => [{ userId: p.buyerId, audience: 'BUYER' }];
const provider = (p: any): Recipient[] => [{ userId: p.providerId, audience: 'PROVIDER' }];
const user = (p: any): Recipient[] => [{ userId: p.userId, audience: 'USER' }];
// Verification outcomes: a buyer (FR-KYC-09) gets wording that does not talk about receiving requests.
const kycAudience = (p: any): Recipient[] => [{ userId: p.userId, audience: p.buyer ? 'BUYER' : 'USER' }];

const same = (title: string, body: string, zhTitle: string, zhBody: string) => ({ en: { title, body }, zh: { title: zhTitle, body: zhBody } });

export const RULES: Record<string, Rule> = {
  'quotation.submitted': {
    category: 'QUOTES', recipients: buyer,
    copy: { BUYER: same('New quotation', 'A provider sent you a quotation. Compare it with the others.', '收到新报价', '有服务商向您发送了报价，可与其他报价对比。') },
  },
  'quotation.expiring': {
    category: 'QUOTES', recipients: both,
    copy: {
      BUYER: same('A quotation expires tomorrow', 'One of your quotations stops being valid within 24 hours. Decide before then, or ask for more time.', '报价明天到期', '您收到的一份报价将在24小时内失效，请尽快决定，或请对方延长有效期。'),
      PROVIDER: same('Your quotation expires tomorrow', 'Your quotation stops being valid within 24 hours. Send a revised one if you want to keep the offer open.', '您的报价明天到期', '您的报价将在24小时内失效，如需保留报价请发送修订版。'),
    },
  },
  'quotation.expired': {
    category: 'QUOTES', recipients: both,
    copy: {
      BUYER: same('A quotation has expired', 'A quotation is no longer valid. Ask the provider for a new one.', '报价已过期', '一份报价已失效，请向服务商索取新报价。'),
      PROVIDER: same('Your quotation has expired', 'Your quotation is no longer valid. Send a revised one if the buyer is still interested.', '您的报价已过期', '您的报价已失效，如买家仍有意向请发送修订版。'),
    },
  },
  'quotation.rejected': {
    category: 'QUOTES', recipients: provider,
    copy: { PROVIDER: same('Quotation declined', 'A buyer declined your quotation. Open it to read their comment.', '报价被拒绝', '买家拒绝了您的报价，打开查看对方的留言。') },
  },
  'quotation.changes_requested': {
    category: 'QUOTES', recipients: provider,
    copy: { PROVIDER: same('Changes requested', 'A buyer asked you to change your quotation. Read the comment and send a revised version.', '买家要求修改报价', '买家希望您修改报价。请查看留言并发送修改后的版本。') },
  },
  'request.invited': {
    category: 'QUOTES', recipients: provider,
    copy: { PROVIDER: same('You were invited', 'A buyer invited you to quote on their request. Open your inbox to see it.', '您收到邀请', '有买家邀请您为其需求报价，请打开需求箱查看。') },
  },
  'request.expired': {
    category: 'QUOTES', recipients: buyer,
    copy: { BUYER: same('Request expired', 'Your request reached its deadline. You can post it again.', '需求已过期', '您的需求已到截止时间，可以重新发布。') },
  },
  'order.created': {
    category: 'ORDERS', recipients: provider,
    copy: { PROVIDER: same('Quotation accepted', 'A buyer accepted your quotation. You will be told when they pay.', '报价已被接受', '买家已接受您的报价，付款后我们会通知您。') },
  },
  'payment.captured': {
    category: 'PAYMENTS', recipients: both,
    copy: {
      BUYER: same('Payment received', 'Your payment is held safely until you confirm delivery.', '付款已收到', '您的付款将被安全托管，直到您确认收货。'),
      PROVIDER: same('Order paid', 'The buyer has paid. Ship the goods and add proof of shipment.', '订单已付款', '买家已付款，请发货并上传发货凭证。'),
    },
  },
  'order.shipped': {
    category: 'ORDERS', recipients: buyer,
    copy: { BUYER: same('Your order has shipped', 'Keep your delivery code ready for when it arrives.', '订单已发货', '货物送达时请准备好您的收货码。') },
  },
  'order.tracking': {
    category: 'ORDERS', recipients: buyer,
    copy: { BUYER: same('Tracking update', 'There is a new update on your parcel.', '物流更新', '您的包裹有新的物流动态。') },
  },
  'order.delivered': {
    category: 'ORDERS', recipients: both,
    copy: {
      BUYER: same('Delivered', 'Please confirm everything is right to release payment.', '已送达', '请确认无误后放款。'),
      PROVIDER: same('Delivered', 'The order was delivered. Payment is released once the buyer confirms.', '已送达', '订单已送达，买家确认后将放款。'),
    },
  },
  'order.completed': {
    category: 'PAYMENTS', recipients: provider,
    copy: { PROVIDER: same('Order completed', 'Your payout is on its way.', '订单已完成', '您的款项即将发放。') },
  },
  'order.cancelled': {
    category: 'ORDERS', recipients: both,
    copy: {
      BUYER: same('Order cancelled', 'This order was cancelled. Any payment is refunded.', '订单已取消', '该订单已取消，已付款项将退还。'),
      PROVIDER: same('Order cancelled', 'This order was cancelled.', '订单已取消', '该订单已取消。'),
    },
  },
  'review.replied': {
    category: 'ORDERS', recipients: (p) => [{ userId: p.reviewerId, audience: 'BUYER' }],
    copy: { BUYER: same('A reply to your review', 'The provider answered your review.', '您的评价有了回复', '服务商回复了您的评价。') },
  },
  'order.purchased': {
    category: 'ORDERS', recipients: buyer,
    copy: { BUYER: same('Your goods were purchased', 'The provider bought your goods. They will be inspected before shipping.', '货物已采购', '服务商已采购您的货物，发货前将进行检验。') },
  },
  'order.inspected': {
    category: 'ORDERS', recipients: buyer,
    copy: { BUYER: same('Your goods were inspected', 'The provider inspected your goods. They are being prepared to ship.', '货物已检验', '服务商已检验您的货物，正在准备发货。') },
  },
  'dispute.opened': {
    category: 'ORDERS', recipients: both,
    copy: {
      BUYER: same('Dispute opened', 'The funds are on hold while our team reviews the order.', '已发起争议', '平台审核期间款项已冻结。'),
      PROVIDER: same('Dispute opened', 'A dispute was opened on an order. The funds are on hold.', '已发起争议', '订单已发起争议，款项已冻结。'),
    },
  },
  'dispute.response': {
    category: 'ORDERS',
    recipients: (p) => (p.authorId === p.buyerId ? provider(p) : buyer(p)),
    copy: {
      BUYER: same('New dispute response', 'The provider added to the dispute. Open the order to read it.', '争议有新回复', '服务商补充了争议说明，请打开订单查看。'),
      PROVIDER: same('New dispute response', 'The buyer added to the dispute. Open the order to read it.', '争议有新回复', '买家补充了争议说明，请打开订单查看。'),
    },
  },
  'shipment.quote': {
    category: 'ORDERS', recipients: (p) => [{ userId: p.recipientId, audience: 'PROVIDER' }],
    copy: { PROVIDER: same('New shipping quote', 'A logistics partner quoted on your shipment request. Open the order to compare.', '收到新的运输报价', '有物流商对您的运输需求报价，打开订单查看比较。') },
  },
  'shipment.assigned': {
    category: 'ORDERS', recipients: (p) => [{ userId: p.recipientId, audience: 'PROVIDER' }],
    copy: { PROVIDER: same('You were chosen', 'A provider accepted your shipping quote. Open Jobs to see the shipment.', '您已被选中', '服务商接受了您的运输报价，请在任务中查看该货运。') },
  },
  'dispute.info_requested': {
    category: 'ORDERS', recipients: both,
    copy: {
      BUYER: same('We need more information', 'Our team asked for more detail on your dispute. Open the order to answer.', '需要补充信息', '平台需要您补充争议的更多信息，请打开订单回复。'),
      PROVIDER: same('We need more information', 'Our team asked for more detail on a dispute. Open the order to answer.', '需要补充信息', '平台需要您补充争议的更多信息，请打开订单回复。'),
    },
  },
  'dispute.resolved': {
    category: 'ORDERS', recipients: both,
    copy: {
      BUYER: same('Dispute resolved', 'Our team has decided. Open the order to see the outcome.', '争议已处理', '平台已作出裁决，请打开订单查看结果。'),
      PROVIDER: same('Dispute resolved', 'Our team has decided. Open the order to see the outcome.', '争议已处理', '平台已作出裁决，请打开订单查看结果。'),
    },
  },
  'payout.paid': {
    category: 'PAYMENTS', recipients: provider,
    copy: { PROVIDER: same('Payout sent', 'We have sent your payout. It can take a little while to arrive.', '款项已发放', '我们已发放您的款项，到账可能需要一些时间。') },
  },
  'message.sent': {
    category: 'MESSAGES', recipients: (p) => [{ userId: p.recipientId, audience: 'USER' }],
    copy: { USER: same('New message', 'You have a new message.', '新消息', '您有一条新消息。') },
  },
  'kyc.approved': {
    category: 'ACCOUNT', recipients: kycAudience,
    copy: {
      USER: same('You are verified', 'Your account is approved. You can now receive requests.', '认证通过', '您的账户已通过认证，现在可以接收需求了。'),
      BUYER: same('You are a verified buyer', 'Providers will see that you are verified when you send them a request.', '认证通过', '您的账户已通过认证，服务商会看到您是已认证买家。'),
    },
  },
  'kyc.rejected': {
    category: 'ACCOUNT', recipients: kycAudience,
    copy: {
      USER: same('Verification not approved', 'Open Verification to see why and send new documents.', '认证未通过', '请打开“认证”查看原因并重新提交文件。'),
      BUYER: same('Verification not approved', 'Open Verification in your account to see why and send new documents.', '认证未通过', '请在账户中打开“认证”查看原因并重新提交文件。'),
    },
  },
  'kyc.info_requested': {
    category: 'ACCOUNT', recipients: kycAudience,
    copy: {
      USER: same('More information needed', 'We need a few more documents to finish verifying you.', '需要补充资料', '我们需要您补充一些文件才能完成认证。'),
      BUYER: same('More information needed', 'We need a few more documents to finish verifying you. Open Verification in your account.', '需要补充资料', '我们需要您补充一些文件才能完成认证，请在账户中打开“认证”。'),
    },
  },
  'kyc.expiring': {
    category: 'ACCOUNT', recipients: kycAudience,
    copy: {
      USER: same('A document expires soon', 'One of your verification documents runs out within 30 days. Open Verification and send a new one to stay approved.', '文件即将到期', '您的一份认证文件将在30天内到期，请打开“认证”上传新文件以保持认证状态。'),
      BUYER: same('A document expires soon', 'One of your verification documents runs out within 30 days. Open Verification to send a new one and keep your verified mark.', '文件即将到期', '您的一份认证文件将在30天内到期，请打开“认证”上传新文件以保留认证标记。'),
    },
  },
  'kyc.expired': {
    category: 'ACCOUNT', recipients: kycAudience,
    copy: {
      USER: same('Verification expired', 'A document has expired, so your approval has lapsed. Open Verification and send a new document.', '认证已过期', '有文件已过期，您的认证已失效，请打开“认证”上传新文件。'),
      BUYER: same('Verification expired', 'A document has expired, so your verified mark is off. Open Verification to send a new one.', '认证已过期', '有文件已过期，您的认证标记已取消，请打开“认证”上传新文件。'),
    },
  },
  'listing.approved': {
    category: 'ACCOUNT', recipients: user,
    copy: { USER: same('Listing published', 'Buyers can now find your listing in the catalogue.', '商品已上架', '买家现在可以在目录中找到您的商品了。') },
  },
  'listing.rejected': {
    category: 'ACCOUNT', recipients: user,
    copy: { USER: same('Listing not approved', 'Open the listing to read why. You can change it and send it again.', '商品未通过审核', '请打开商品查看原因，修改后可重新提交。') },
  },
  'listing.hidden': {
    category: 'ACCOUNT', recipients: user,
    copy: { USER: same('Listing hidden', 'Your listing is no longer visible to buyers. Open it to see why.', '商品已下架', '您的商品已对买家隐藏，请打开查看原因。') },
  },
  'review.received': {
    category: 'ORDERS', recipients: (p) => [{ userId: p.revieweeId, audience: 'USER' }],
    copy: { USER: same('New review', 'You received a new review.', '收到新评价', '您收到了一条新评价。') },
  },
};

export const EVENT_TYPES = Object.keys(RULES);

export function recipientsFor(type: string, payload: unknown): Recipient[] {
  const rule = RULES[type];
  if (!rule) return [];
  // Skip any recipient the payload did not name, and never notify the same person twice for one event.
  const seen = new Set<string>();
  return rule.recipients(payload).filter((r) => !!r.userId && !seen.has(r.userId) && !!seen.add(r.userId));
}

// An administrator can reword any message (FR-NOT-06). Overrides are kept in the config store as
// { [eventType]: { [audience]: { [locale]: { title, body } } } } and win over the wording in code.
export type TemplateOverrides = Record<string, Partial<Record<Audience, Partial<Record<Locale, { title: string; body: string }>>>>>;

export function renderEvent(type: string, audience: Audience, locale: Locale, overrides: TemplateOverrides = {}): { category: Category; title: string; body: string } | null {
  const rule = RULES[type];
  const copy = rule?.copy[audience];
  if (!rule || !copy) return null;
  const custom = overrides[type]?.[audience]?.[locale];
  return { category: rule.category, ...copy[locale], ...(custom?.title && custom?.body ? custom : {}) };
}

// Default channels per category (FR-NOT preferences). The in-app centre is always on and is not a channel here.
export const DEFAULT_CHANNELS: Record<Category, Channel[]> = {
  ORDERS: ['PUSH', 'EMAIL'],
  PAYMENTS: ['PUSH', 'EMAIL'],
  QUOTES: ['PUSH'],
  MESSAGES: ['PUSH'],
  ACCOUNT: ['PUSH', 'EMAIL'],
};

export const CATEGORIES = Object.keys(DEFAULT_CHANNELS) as Category[];
export const CHANNELS: Channel[] = ['EMAIL', 'SMS', 'PUSH'];

// Explicit user choices override the defaults; anything not chosen follows the default.
export function enabledChannels(category: Category, saved: { category: string; channel: string; enabled: boolean }[]): Channel[] {
  return CHANNELS.filter((ch) => {
    const s = saved.find((x) => x.category === category && x.channel === ch);
    return s ? s.enabled : DEFAULT_CHANNELS[category].includes(ch);
  });
}

// Retry schedule for outside channels: 1 min, 5 min, 30 min, 2 h, then give up.
export const RETRY_DELAYS_MS = [60_000, 300_000, 1_800_000, 7_200_000];
export const MAX_ATTEMPTS = RETRY_DELAYS_MS.length + 1;

export function nextAttemptAt(attemptsSoFar: number, now = new Date()): Date | null {
  const delay = RETRY_DELAYS_MS[attemptsSoFar - 1];
  return delay === undefined ? null : new Date(now.getTime() + delay);
}
