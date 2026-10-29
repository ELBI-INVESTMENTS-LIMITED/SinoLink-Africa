import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'provider_profile_screen.dart';
import 'quote_actions.dart';
import 'requests_repository.dart';

/// One quotation in full (design BA-09): who sent it, how long it stays valid, every cost on its own line, the total in
/// both currencies, and the three things a buyer can do: accept, ask for changes, or turn it down.
class QuoteDetailScreen extends ConsumerStatefulWidget {
  const QuoteDetailScreen({super.key, required this.requestId, required this.quotationId, required this.canDecide});
  final String requestId;
  final String quotationId;

  /// False once the request is no longer open, when nothing can be decided any more.
  final bool canDecide;

  @override
  ConsumerState<QuoteDetailScreen> createState() => _QuoteDetailScreenState();
}

class _QuoteDetailScreenState extends ConsumerState<QuoteDetailScreen> {
  bool _busy = false;

  Future<void> _run(Future<bool> Function() action, {bool leaveOnSuccess = false}) async {
    setState(() => _busy = true);
    final ok = await action();
    if (!mounted) return;
    setState(() => _busy = false);
    if (ok && leaveOnSuccess) Navigator.of(context).pop();
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final quotes = ref.watch(requestQuotationsProvider(widget.requestId));
    final currencies = ref.watch(currenciesProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(l.quotationTitle)),
      body: quotes.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(requestQuotationsProvider(widget.requestId)), child: Text(l.retry))),
        data: (list) {
          final found = [for (final x in list) if (x['id'] == widget.quotationId) x];
          if (found.isEmpty) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.quotationRejectedDone, style: const TextStyle(color: AppColors.muted))));
          final q = found.first;
          final expired = q['expired'] == true;
          final accepted = q['status'] == 'ACCEPTED';
          final sameCurrency = q['currency'] == q['buyerCurrency'];
          String money(String field, {bool buyer = false}) {
            final code = (buyer ? q['buyerCurrency'] : q['currency']) as String;
            return formatMinor('${q[field]}', code, exponentFor(currencies, code));
          }

          final stars = (q['providerRating'] as Map?)?['stars'];
          final count = (q['providerRating'] as Map?)?['count'];
          final change = q['changeRequest'] as Map?;
          final left = DateTime.parse(q['validUntil'] as String).difference(DateTime.now());
          final canAct = widget.canDecide && !expired && !accepted && !_busy;

          return ListView(padding: const EdgeInsets.all(16), children: [
            PCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  Expanded(child: Text(q['providerName'] as String? ?? l.provider, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18))),
                  StatusChip(accepted ? l.statusAccepted : l.verifiedChip, Tone.ok),
                ]),
                const SizedBox(height: 4),
                Text(
                  [
                    stars != null ? l.ratingStars('$stars') : l.noRatingYet,
                    if (count != null && (count as num) > 0) '$count',
                    '${l.leadTime} ${q['leadTimeDays']} ${l.days}',
                  ].join(' · '),
                  style: const TextStyle(fontSize: 14, color: AppColors.muted),
                ),
              ]),
            ),
            const SizedBox(height: 12),
            if (expired)
              Banner12(l.quotationExpired, tone: Tone.bad)
            else
              Container(
                padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 12),
                decoration: BoxDecoration(color: AppColors.amberTint, borderRadius: BorderRadius.circular(12)),
                child: Row(children: [
                  const Icon(Icons.schedule, color: AppColors.amberText),
                  const SizedBox(width: 10),
                  Expanded(child: Text(l.validFor(remainingText(l, left)), style: const TextStyle(color: AppColors.amberText, fontSize: 15, fontWeight: FontWeight.w600))),
                ]),
              ),
            const SizedBox(height: 12),
            PCard(
              child: Column(children: [
                _Line(l.itemsCost, money('itemMinor')),
                _Line(l.shippingCost, money('shippingMinor')),
                _Line(l.otherCost, money('otherMinor')),
                _Line(l.platformFee, money('feeMinor')),
                const Divider(height: 24),
                _Line(sameCurrency ? l.estimatedTotal : '${l.estimatedTotal} (${q['currency']})', money('totalMinor'), bold: true),
                if (!sameCurrency) ...[
                  const SizedBox(height: 4),
                  _Line(l.indicativeRate, money('buyerTotalMinor', buyer: true), muted: true),
                  _Line(l.rate, '${q['fxRate']}', muted: true),
                ],
              ]),
            ),
            if ((q['note'] as String?)?.trim().isNotEmpty == true) ...[
              const SizedBox(height: 12),
              PCard(child: Text(q['note'] as String)),
            ],
            const SizedBox(height: 12),
            OutlinedButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ProviderProfileScreen(providerId: q['providerId'] as String))),
              style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
              child: Text(l.viewProvider),
            ),
            if (change != null) ...[
              const SizedBox(height: 12),
              Banner12('${l.changesAsked(change['comment'] as String)}\n${l.changesAskedWait}', tone: Tone.info),
            ],
            const SizedBox(height: 16),
            FilledButton(
              onPressed: canAct ? () => _run(() => acceptQuotation(context, ref, requestId: widget.requestId, q: q)) : null,
              child: Text(l.acceptAndPay),
            ),
            const SizedBox(height: 10),
            OutlinedButton(
              onPressed: canAct && change == null ? () => _run(() => sendQuotationFeedback(context, ref, requestId: widget.requestId, q: q, kind: FeedbackKind.changes)) : null,
              child: Text(l.requestChanges),
            ),
            const SizedBox(height: 6),
            TextButton(
              onPressed: canAct ? () => _run(() => sendQuotationFeedback(context, ref, requestId: widget.requestId, q: q, kind: FeedbackKind.reject), leaveOnSuccess: true) : null,
              style: TextButton.styleFrom(foregroundColor: AppColors.error),
              child: Text(l.rejectQuotation, style: const TextStyle(decoration: TextDecoration.underline)),
            ),
            TextButton.icon(
              onPressed: () => messageProvider(context, ref, requestId: widget.requestId, q: q),
              icon: const Icon(Icons.chat_bubble_outline),
              label: Text(l.message),
            ),
          ]);
        },
      ),
    );
  }
}

class _Line extends StatelessWidget {
  const _Line(this.label, this.value, {this.bold = false, this.muted = false});
  final String label;
  final String value;
  final bool bold;
  final bool muted;

  @override
  Widget build(BuildContext context) {
    final color = muted ? AppColors.muted : AppColors.text;
    return Padding(
      padding: const EdgeInsets.symmetric(vertical: 4),
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
        Expanded(child: Text(label, style: TextStyle(fontSize: bold ? 17 : (muted ? 14 : 16), fontWeight: bold ? FontWeight.w700 : FontWeight.w400, color: color))),
        const SizedBox(width: 12),
        Text(value, style: monoStyle(size: bold ? 16 : 14, color: color, weight: bold ? FontWeight.w700 : FontWeight.w500)),
      ]),
    );
  }
}
