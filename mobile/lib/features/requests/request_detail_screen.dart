import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../chat/chat_screen.dart';
import '../orders/order_detail_screen.dart';
import '../profile/profile_repository.dart';
import 'quote_comparison_screen.dart';
import 'request_facts.dart';
import 'request_list_screen.dart';
import 'requests_repository.dart';

/// A buyer's request: its status, and once open, the quotations to compare and accept (FR-QUO).
class RequestDetailScreen extends ConsumerStatefulWidget {
  const RequestDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<RequestDetailScreen> createState() => _RequestDetailScreenState();
}

class _RequestDetailScreenState extends ConsumerState<RequestDetailScreen> {
  bool _busy = false;

  void _toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<Response?> _act(String path, {bool idem = false, Json? data}) async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      final r = await ref.read(dioProvider).post(path, data: data, options: idem ? idempotent() : null);
      ref.invalidate(requestDetailProvider(widget.id));
      ref.invalidate(requestQuotationsProvider(widget.id));
      ref.invalidate(myRequestsProvider);
      return r;
    } on DioException catch (e) {
      final code = errorCode(e);
      if (mounted) _toast(code == 'QUOTATION_CHANGED' ? l.quotationChanged : code == 'QUOTATION_EXPIRED' ? l.quotationExpired : l.saveFailed);
      ref.invalidate(requestQuotationsProvider(widget.id));
      return null;
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _accept(Json q) async {
    final l = AppLocalizations.of(context);
    final exp = exponentFor(ref.read(currenciesProvider).value, q['buyerCurrency'] as String);
    final total = formatMinor('${q['buyerTotalMinor']}', q['buyerCurrency'] as String, exp);
    final ok = await showDialog<bool>(
      context: context,
      builder: (c) => AlertDialog(
        title: Text(l.acceptQuotation),
        content: Text(l.acceptConfirm(total, q['providerName'] as String? ?? '')),
        actions: [
          TextButton(onPressed: () => Navigator.pop(c, false), child: Text(l.cancel)),
          FilledButton(onPressed: () => Navigator.pop(c, true), child: Text(l.accept)),
        ],
      ),
    );
    if (ok != true) return;
    final r = await _act('/quotations/${q['id']}/accept', idem: true, data: {'version': q['version']});
    // Accepting creates the order; take the buyer straight to it so they can pay.
    if (r != null && mounted) await Navigator.of(context).push(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: r.data['id'] as String)));
  }

  Future<void> _message(Json q) async {
    final l = AppLocalizations.of(context);
    try {
      final r = await ref.read(dioProvider).post('/threads', data: {'requestId': widget.id, 'providerId': q['providerId']});
      if (!mounted) return;
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ChatScreen(threadId: r.data['id'] as String, title: q['providerName'] as String? ?? l.messages)));
    } on DioException {
      if (mounted) _toast(l.saveFailed);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final detail = ref.watch(requestDetailProvider(widget.id));
    final currencies = ref.watch(currenciesProvider).value;

    return Scaffold(
      appBar: AppBar(title: Text(l.requestDetails)),
      body: detail.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(requestDetailProvider(widget.id)), child: Text(l.retry))),
        data: (r) {
          final status = r['status'] as String;
          final quotes = status == 'DRAFT' ? null : ref.watch(requestQuotationsProvider(widget.id));
          return ListView(padding: const EdgeInsets.all(16), children: [
            Text(r['title'] as String, style: Theme.of(context).textTheme.titleLarge),
            const SizedBox(height: 4),
            Chip(label: Text(statusLabel(l, status))),
            const SizedBox(height: 8),
            Text(r['description'] as String),
            const SizedBox(height: 8),
            Text('${l.quantity}: ${r['quantity']} · ${r['currency']} · ${r['destinationCountry']}'),
            RequestFacts(request: r, currencies: currencies),
            if ((r['images'] as List).isNotEmpty) ...[
              const SizedBox(height: 12),
              SizedBox(
                height: 84,
                child: ListView(scrollDirection: Axis.horizontal, children: [
                  for (final i in r['images'] as List)
                    Padding(padding: const EdgeInsets.only(right: 8), child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(i['url'] as String, width: 84, height: 84, fit: BoxFit.cover))),
                ]),
              ),
            ],
            const SizedBox(height: 16),
            if (status == 'DRAFT') ...[
              FilledButton(onPressed: _busy ? null : () => _act('/requests/${widget.id}/publish', idem: true), child: Text(l.publishRequest)),
              TextButton(onPressed: _busy ? null : () => _act('/requests/${widget.id}/cancel'), child: Text(l.discardDraft)),
            ],
            if (status == 'OPEN') TextButton(onPressed: _busy ? null : () => _act('/requests/${widget.id}/cancel'), child: Text(l.cancelRequest)),
            if (quotes != null) ...[
              const Divider(height: 32),
              Text(l.quotations, style: Theme.of(context).textTheme.titleMedium),
              quotes.when(
                loading: () => const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
                error: (_, __) => TextButton(onPressed: () => ref.invalidate(requestQuotationsProvider(widget.id)), child: Text(l.retry)),
                data: (list) => list.isEmpty
                    ? Padding(padding: const EdgeInsets.symmetric(vertical: 16), child: Text(l.noQuotesYet))
                    : Column(children: [
                        if (list.length > 1)
                          Align(
                            alignment: Alignment.centerLeft,
                            child: OutlinedButton.icon(
                              icon: const Icon(Icons.compare_arrows),
                              label: Text(l.compareQuotes),
                              onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                                builder: (_) => QuoteComparisonScreen(requestId: widget.id, canAccept: status == 'OPEN' && !_busy, onAccept: _accept, onMessage: _message),
                              )),
                            ),
                          ),
                        for (var i = 0; i < list.length; i++)
                          _QuoteCard(
                            q: list[i],
                            cheapest: i == 0 && list.length > 1,
                            exponent: exponentFor(currencies, list[i]['buyerCurrency'] as String),
                            quoteExponent: exponentFor(currencies, list[i]['currency'] as String),
                            canAccept: status == 'OPEN' && !_busy,
                            onAccept: () => _accept(list[i]),
                            onMessage: () => _message(list[i]),
                          ),
                      ]),
              ),
            ],
          ]);
        },
      ),
    );
  }
}

class _QuoteCard extends StatelessWidget {
  const _QuoteCard({required this.q, required this.cheapest, required this.exponent, required this.quoteExponent, required this.canAccept, required this.onAccept, required this.onMessage});
  final Json q;
  final bool cheapest;
  final int exponent;
  final int quoteExponent;
  final bool canAccept;
  final VoidCallback onAccept;
  final VoidCallback onMessage;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final accepted = q['status'] == 'ACCEPTED';
    final expired = q['expired'] == true;
    final same = q['currency'] == q['buyerCurrency'];
    return Card(
      margin: const EdgeInsets.only(top: 12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(q['providerName'] as String? ?? l.provider, style: Theme.of(context).textTheme.titleSmall)),
            if ((q['providerRating'] as Map?)?['stars'] != null) Padding(padding: const EdgeInsets.only(right: 8), child: Text('★ ${q['providerRating']['stars']} (${q['providerRating']['count']})')),
            if (cheapest) Chip(label: Text(l.lowestPrice)),
            if (accepted) Chip(label: Text(l.statusAccepted)),
          ]),
          const SizedBox(height: 6),
          Text(formatMinor('${q['buyerTotalMinor']}', q['buyerCurrency'] as String, exponent), style: Theme.of(context).textTheme.headlineSmall),
          if (!same) Text('${formatMinor('${q['totalMinor']}', q['currency'] as String, quoteExponent)} · ${l.rate} ${q['fxRate']}'),
          const SizedBox(height: 6),
          Text('${l.itemsCost}: ${formatMinor('${q['itemMinor']}', q['currency'] as String, quoteExponent)}'),
          Text('${l.shippingCost}: ${formatMinor('${q['shippingMinor']}', q['currency'] as String, quoteExponent)}'),
          Text('${l.platformFee}: ${formatMinor('${q['feeMinor']}', q['currency'] as String, quoteExponent)}'),
          Text('${l.leadTime}: ${q['leadTimeDays']} ${l.days}'),
          Text(expired ? l.quotationExpired : '${l.validUntil}: ${(q['validUntil'] as String).substring(0, 10)}'),
          if ((q['note'] as String?)?.isNotEmpty == true) Padding(padding: const EdgeInsets.only(top: 6), child: Text(q['note'] as String)),
          const SizedBox(height: 8),
          Row(children: [
            OutlinedButton.icon(onPressed: onMessage, icon: const Icon(Icons.chat_bubble_outline), label: Text(l.message)),
            const Spacer(),
            if (!accepted) FilledButton(onPressed: canAccept && !expired ? onAccept : null, child: Text(l.accept)),
          ]),
        ]),
      ),
    );
  }
}
