import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import 'quote_actions.dart';
import 'quote_comparison_screen.dart';
import 'quote_detail_screen.dart';
import 'request_facts.dart';
import 'request_list_screen.dart';
import 'request_wizard_screen.dart';
import 'requests_repository.dart';

/// A buyer's request: its status, and once open, the quotations to compare, open and decide on (FR-QUO).
class RequestDetailScreen extends ConsumerStatefulWidget {
  const RequestDetailScreen({super.key, required this.id});
  final String id;

  @override
  ConsumerState<RequestDetailScreen> createState() => _RequestDetailScreenState();
}

class _RequestDetailScreenState extends ConsumerState<RequestDetailScreen> {
  bool _busy = false;

  void _toast(String m) => ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(m)));

  Future<void> _act(String path, {bool idem = false}) async {
    final l = AppLocalizations.of(context);
    setState(() => _busy = true);
    try {
      await ref.read(dioProvider).post(path, options: idem ? idempotent() : null);
      ref.invalidate(requestDetailProvider(widget.id));
      ref.invalidate(requestQuotationsProvider(widget.id));
      ref.invalidate(myRequestsProvider);
    } on DioException {
      if (mounted) _toast(l.saveFailed);
      ref.invalidate(requestQuotationsProvider(widget.id));
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _accept(Json q) async {
    setState(() => _busy = true);
    await acceptQuotation(context, ref, requestId: widget.id, q: q);
    if (mounted) setState(() => _busy = false);
  }

  Future<void> _message(Json q) => messageProvider(context, ref, requestId: widget.id, q: q);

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
          final (chipLabel, tone) = requestChip(l, r);
          return ListView(padding: const EdgeInsets.all(16), children: [
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: Text(r['title'] as String, style: displayStyle(22))),
              const SizedBox(width: 8),
              StatusChip(status == 'OPEN' ? statusLabel(l, status) : chipLabel, status == 'OPEN' ? Tone.info : tone),
            ]),
            const SizedBox(height: 10),
            Text(r['description'] as String),
            const SizedBox(height: 8),
            Text('${l.quantity}: ${r['quantity']} · ${r['currency']} · ${r['destinationCountry']}', style: const TextStyle(color: AppColors.muted)),
            RequestFacts(request: r, currencies: currencies),
            if ((r['images'] as List).isNotEmpty) ...[
              const SizedBox(height: 12),
              SizedBox(
                height: 84,
                child: ListView(scrollDirection: Axis.horizontal, children: [
                  for (final i in r['images'] as List)
                    Padding(padding: const EdgeInsets.only(right: 8), child: ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.network(i['url'] as String, width: 84, height: 84, fit: BoxFit.cover))),
                ]),
              ),
            ],
            const SizedBox(height: 16),
            if (status == 'DRAFT') ...[
              FilledButton(onPressed: _busy ? null : () => _act('/requests/${widget.id}/publish', idem: true), child: Text(l.publishRequest)),
              const SizedBox(height: 8),
              OutlinedButton(
                onPressed: _busy
                    ? null
                    : () async {
                        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestWizardScreen(draft: Map<String, dynamic>.from(r))));
                        ref.invalidate(requestDetailProvider(widget.id));
                        ref.invalidate(myRequestsProvider);
                      },
                child: Text(l.editDraft),
              ),
              const SizedBox(height: 8),
              TextButton(onPressed: _busy ? null : () => _act('/requests/${widget.id}/cancel'), style: TextButton.styleFrom(foregroundColor: AppColors.error), child: Text(l.discardDraft)),
            ],
            if (status == 'OPEN')
              OutlinedButton(
                onPressed: _busy ? null : () => _act('/requests/${widget.id}/cancel'),
                style: OutlinedButton.styleFrom(foregroundColor: AppColors.error, side: const BorderSide(color: AppColors.error, width: 2)),
                child: Text(l.cancelRequest),
              ),
            if (quotes != null) ...[
              const SizedBox(height: 20),
              Eyebrow(l.quotations),
              const SizedBox(height: 8),
              quotes.when(
                loading: () => const Padding(padding: EdgeInsets.all(24), child: Center(child: CircularProgressIndicator())),
                error: (_, __) => TextButton(onPressed: () => ref.invalidate(requestQuotationsProvider(widget.id)), child: Text(l.retry)),
                data: (list) => list.isEmpty
                    ? PCard(child: Text(l.noQuotesYet, style: const TextStyle(color: AppColors.muted)))
                    : Column(crossAxisAlignment: CrossAxisAlignment.stretch, children: [
                        if (list.length > 1) ...[
                          OutlinedButton.icon(
                            icon: const Icon(Icons.compare_arrows),
                            label: Text(l.compareQuotes),
                            onPressed: () => Navigator.of(context).push(MaterialPageRoute(
                              builder: (_) => QuoteComparisonScreen(requestId: widget.id, canAccept: status == 'OPEN' && !_busy, onAccept: _accept, onMessage: _message),
                            )),
                          ),
                          const SizedBox(height: 12),
                        ],
                        for (var i = 0; i < list.length; i++) ...[
                          _QuoteCard(
                            q: list[i],
                            cheapest: i == 0 && list.length > 1,
                            exponent: exponentFor(currencies, list[i]['buyerCurrency'] as String),
                            onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => QuoteDetailScreen(requestId: widget.id, quotationId: list[i]['id'] as String, canDecide: status == 'OPEN'))),
                          ),
                          const SizedBox(height: 12),
                        ],
                      ]),
              ),
            ],
          ]);
        },
      ),
    );
  }
}

/// A quotation at a glance. The full costs, and the decisions, are one tap away on the quotation itself.
class _QuoteCard extends StatelessWidget {
  const _QuoteCard({required this.q, required this.cheapest, required this.exponent, required this.onTap});
  final Json q;
  final bool cheapest;
  final int exponent;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final accepted = q['status'] == 'ACCEPTED';
    final expired = q['expired'] == true;
    final stars = (q['providerRating'] as Map?)?['stars'];
    return PCard(
      onTap: onTap,
      borderColor: q['changeRequest'] != null ? AppColors.info : AppColors.border,
      child: Opacity(
        opacity: expired && !accepted ? 0.6 : 1,
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(child: Text(q['providerName'] as String? ?? l.provider, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
            if (stars != null) Padding(padding: const EdgeInsets.only(left: 8), child: Text('★ $stars', style: const TextStyle(color: AppColors.amberDot, fontWeight: FontWeight.w600))),
          ]),
          const SizedBox(height: 6),
          Text(formatMinor('${q['buyerTotalMinor']}', q['buyerCurrency'] as String, exponent), style: displayStyle(24)),
          const SizedBox(height: 4),
          Text('${l.leadTime}: ${q['leadTimeDays']} ${l.days}', style: const TextStyle(fontSize: 14, color: AppColors.muted)),
          const SizedBox(height: 8),
          Wrap(spacing: 8, runSpacing: 6, children: [
            if (accepted) StatusChip(l.statusAccepted, Tone.ok),
            if (expired && !accepted) StatusChip(l.quotationExpired, Tone.bad),
            if (cheapest && !expired) StatusChip(l.lowestPrice, Tone.ok),
            if (q['changeRequest'] != null) StatusChip(l.changesRequestedChip, Tone.info),
          ]),
          const SizedBox(height: 4),
          Align(alignment: Alignment.centerRight, child: Text(l.viewQuotation, style: const TextStyle(color: AppColors.primary, fontWeight: FontWeight.w600))),
        ]),
      ),
    );
  }
}
