// Channel adapters (FR-EXT-02). Providers are chosen later (OI-06); each plugs in behind one of these.
export abstract class EmailAdapter {
  abstract send(msg: { to: string; subject: string; text: string; html?: string }): Promise<void>;
}
export abstract class SmsAdapter {
  abstract send(msg: { to: string; text: string }): Promise<void>;
}
export abstract class PushAdapter {
  abstract send(msg: { token: string; title: string; body: string; data?: Record<string, string> }): Promise<void>;
}
