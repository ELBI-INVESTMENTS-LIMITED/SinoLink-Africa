// FR-MSG-07: spot phone numbers, email addresses and links to other messengers or sites in a message, so an
// administrator can see who is trying to take a deal off the platform. A flag never blocks delivery in the MVP.
const EMAIL = /[A-Z0-9._%+-]+\s?(?:@|\(at\)|\[at\])\s?[A-Z0-9.-]+\s?(?:\.|\(dot\)|\[dot\])\s?[A-Z]{2,}/i;
const LINK = /(?:https?:\/\/|www\.)\S+|\b(?:wa\.me|t\.me|bit\.ly)\/\S+/i;
const MESSENGER = /\b(?:whats\s?app|wechat|weixin|telegram|signal|viber|skype|line\s?id)\b[^\n]{0,20}[:：+\d@]/i;
const MESSENGER_ZH = /(?:微信|威信|薇信)[^\n]{0,6}?[:：]?\s*[A-Za-z0-9_-]{4,}/i;

// Seven or more digits once spaces, dashes, dots and brackets are ignored; a price or quantity rarely looks like this.
// Digits that belong to a reference such as SL-20261118-001 do not count.
function hasPhoneNumber(text: string): boolean {
  const runs = text.match(/(?<![\w-])\+?\d[\d\s().-]{5,}\d/g) ?? [];
  return runs.some((r) => r.replace(/\D/g, '').length >= 7);
}

export function leaksContactDetails(text: string): boolean {
  if (!text) return false;
  return EMAIL.test(text) || LINK.test(text) || MESSENGER.test(text) || MESSENGER_ZH.test(text) || hasPhoneNumber(text);
}
