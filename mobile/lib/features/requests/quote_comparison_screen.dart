import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart';
import 'requests_repository.dart';

const _labelWidth = 104.0;
const _columnWidth = 156.0;

/// Which quotations stand out. Ties all count, so two equally cheap offers are both marked.
class ComparisonHighlights {
  const ComparisonHighlights({required this.lowestTotal, required this.fastest});
  final Set<String> lowestTotal;
  final Set<String> fastest;

  /// Expired quotations cannot be accepted, so they never win a highlight.
  factory ComparisonHighlights.of(List<Json> quotes) {
    final open = [for (final q in quotes) if (q['expired'] != true) q];
    Set<String> best(num Function(Json) value) {
      if (open.isEmpty) return {};
      final min = open.map(value).reduce((a, b) => a < b ? a : b);
      return {for (final q in open) if (value(q) == min) q['id'] as String};
    }

    return ComparisonHighlights(
      lowestTotal: best((q) => BigInt.parse('${q['buyerTotalMinor']}').toInt()),
      fastest: best((q) => (q['leadTimeDays'] as num)),
    );
  }
}

class _Row {
  const _Row(this.height, this.label, this.cell);
  final double height;
  final String Function(AppLocalizations) label;
  final Widget Function(BuildContext, Json) cell;
}

/// FR-QUO-07: the quotations for one request side by side, every cost component on its own line.
/// The labels stay put while the quotations scroll sideways.
class QuoteComparisonScreen extends ConsumerWidget {
  const QuoteComparisonScreen({super.key, required this.requestId, required this.canAccept, required this.onAccept, required this.onMessage});
  final String requestId;
  final bool canAccept;
  final Future<void> Function(Json quote) onAccept;
  final Future<void> Function(Json quote) onMessage;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final quotes = ref.watch(requestQuotationsProvider(requestId));
    final currencies = ref.watch(currenciesProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(l.compareTitle)),
      body: quotes.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(requestQuotationsProvider(requestId)), child: Text(l.retry))),
        data: (list) => list.isEmpty ? Center(child: Text(l.noQuotesYet)) : _table(context, l, list, currencies),
      ),
    );
  }

  Widget _table(BuildContext context, AppLocalizations l, List<Json> list, List<Json>? currencies) {
    final scheme = Theme.of(context).colorScheme;
    final marks = ComparisonHighlights.of(list);
    // Rows have fixed heights so the labels line up with the cells; they grow with the reader's text size.
    final scale = MediaQuery.textScalerOf(context).scale(1).clamp(1.0, 2.0);
    String money(Json q, String field, {bool buyer = false}) {
      final code = (buyer ? q['buyerCurrency'] : q['currency']) as String;
      return formatMinor('${q[field]}', code, exponentFor(currencies, code));
    }

    Widget text(String s, {TextStyle? style, int lines = 1}) => Text(s, style: style, maxLines: lines, overflow: TextOverflow.ellipsis);
    Widget tag(String s) => Padding(
          padding: const EdgeInsets.only(top: 2),
          child: Container(
            padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
            decoration: BoxDecoration(color: AppColors.orangeTint, borderRadius: BorderRadius.circular(8)),
            child: Text(s, style: const TextStyle(color: AppColors.orangeText, fontSize: 12, fontWeight: FontWeight.w700)),
          ),
        );

    final rows = <_Row>[
      _Row(96, (l) => l.provider, (c, q) {
        final stars = (q['providerRating'] as Map?)?['stars'];
        return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
          text(q['providerName'] as String? ?? l.provider, style: Theme.of(c).textTheme.titleSmall, lines: 2),
          if (stars != null) Text('★ $stars (${q['providerRating']['count']})'),
          if (q['status'] == 'ACCEPTED') Text(l.statusAccepted, style: TextStyle(color: scheme.primary)),
        ]);
      }),
      _Row(72, (l) => l.total, (c, q) {
        final low = marks.lowestTotal.contains(q['id']) && list.length > 1;
        return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
          text(money(q, 'buyerTotalMinor', buyer: true), style: monoStyle(size: 17, weight: FontWeight.w700, color: low ? AppColors.primary : AppColors.text)),
          if (low) tag(l.lowestPrice),
        ]);
      }),
      _Row(60, (l) => l.quotedIn, (c, q) => q['currency'] == q['buyerCurrency']
          ? const Text('–')
          : Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
              text(money(q, 'totalMinor')),
              Text('${l.rate} ${q['fxRate']}', style: Theme.of(c).textTheme.bodySmall),
            ])),
      _Row(44, (l) => l.itemsCost, (c, q) => text(money(q, 'itemMinor'))),
      _Row(44, (l) => l.shippingCost, (c, q) => text(money(q, 'shippingMinor'))),
      _Row(44, (l) => l.otherCost, (c, q) => text(money(q, 'otherMinor'))),
      _Row(44, (l) => l.platformFee, (c, q) => text(money(q, 'feeMinor'))),
      _Row(64, (l) => l.leadTime, (c, q) {
        final fast = marks.fastest.contains(q['id']) && list.length > 1;
        return Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.center, children: [
          Text('${q['leadTimeDays']} ${l.days}'),
          if (fast) tag(l.fastest),
        ]);
      }),
      _Row(52, (l) => l.validUntil, (c, q) => q['expired'] == true
          ? Text(l.quotationExpired, style: TextStyle(color: scheme.error))
          : Text((q['validUntil'] as String).substring(0, 10))),
      _Row(84, (l) => l.note, (c, q) => text((q['note'] as String?)?.trim().isNotEmpty == true ? q['note'] as String : '–', lines: 3)),
      _Row(64, (l) => '', (c, q) {
        final accepted = q['status'] == 'ACCEPTED';
        final expired = q['expired'] == true;
        return Row(children: [
          IconButton(tooltip: l.message, icon: const Icon(Icons.chat_bubble_outline), onPressed: () => onMessage(q)),
          if (!accepted)
            Expanded(
              child: FilledButton(
                onPressed: canAccept && !expired
                    ? () async {
                        // Accepting leads to the order, so leave the comparison first and let the request screen take over.
                        Navigator.of(c).pop();
                        await onAccept(q);
                      }
                    : null,
                child: Text(l.accept),
              ),
            ),
        ]);
      }),
    ];

    // Content keeps its natural size and wraps at the column width; only if it is still taller than its row (very large
    // text) does it shrink to fit, so nothing is ever cut off or overflows.
    Widget fit(double width, Widget child) => FittedBox(fit: BoxFit.scaleDown, alignment: Alignment.centerLeft, child: SizedBox(width: width, child: child));

    BoxDecoration band(int i) => BoxDecoration(
          color: i.isEven ? scheme.surfaceContainerLow : null,
          border: Border(bottom: BorderSide(color: scheme.outlineVariant, width: 0.5)),
        );

    return SingleChildScrollView(
      child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
          width: _labelWidth,
          child: Column(children: [
            for (var i = 0; i < rows.length; i++)
              Container(
                height: rows[i].height * scale,
                alignment: Alignment.centerLeft,
                padding: const EdgeInsets.symmetric(horizontal: 12),
                decoration: band(i),
                child: fit(_labelWidth - 24, Text(rows[i].label(l), style: Theme.of(context).textTheme.labelMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
              ),
          ]),
        ),
        Expanded(
          child: SingleChildScrollView(
            scrollDirection: Axis.horizontal,
            child: Row(children: [
              for (final q in list)
                Opacity(
                  opacity: q['expired'] == true ? 0.55 : 1,
                  child: SizedBox(
                    width: _columnWidth,
                    child: Column(children: [
                      for (var i = 0; i < rows.length; i++)
                        Container(
                          height: rows[i].height * scale,
                          alignment: Alignment.centerLeft,
                          padding: const EdgeInsets.symmetric(horizontal: 12),
                          decoration: band(i),
                          child: fit(_columnWidth - 24, rows[i].cell(context, q)),
                        ),
                    ]),
                  ),
                ),
            ]),
          ),
        ),
      ]),
    );
  }
}
