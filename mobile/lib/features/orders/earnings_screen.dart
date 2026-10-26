import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../notifications/notifications_repository.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';

/// "Amount per currency" lines, because totals in different currencies must never be added together.
Widget moneyLines(BuildContext context, Map? amounts, List<Json>? currencies) {
  final entries = (amounts ?? {}).entries.toList();
  if (entries.isEmpty) return Text('—', style: Theme.of(context).textTheme.headlineSmall);
  return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    for (final e in entries)
      Text(formatMinor('${e.value}', e.key as String, exponentFor(currencies, e.key as String)), style: Theme.of(context).textTheme.headlineSmall),
  ]);
}

/// Provider "Earnings" tab: what is waiting to be paid, what has been paid, and how the provider is rated.
class EarningsScreen extends ConsumerWidget {
  const EarningsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final summary = ref.watch(orderSummaryProvider);
    final currencies = ref.watch(currenciesProvider).value;
    return summary.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(orderSummaryProvider), child: Text(l.retry))),
      data: (s) {
        final rating = s['rating'] as Map?;
        return RefreshIndicator(
          onRefresh: () async => ref.invalidate(orderSummaryProvider),
          child: ListView(padding: const EdgeInsets.all(16), children: [
            Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l.pendingPayout, style: Theme.of(context).textTheme.titleSmall),
              moneyLines(context, s['pending'] as Map?, currencies),
            ]))),
            Card(child: Padding(padding: const EdgeInsets.all(16), child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(l.paidOut, style: Theme.of(context).textTheme.titleSmall),
              moneyLines(context, s['paid'] as Map?, currencies),
            ]))),
            Card(child: ListTile(title: Text(l.completedOrders), trailing: Text('${s['completed']}'))),
            Card(child: ListTile(title: Text(l.openOrders), trailing: Text('${s['open']}'))),
            Card(
              child: ListTile(
                title: Text(l.yourRating),
                trailing: Text(rating == null || rating['stars'] == null ? l.noRatingsYet : '${rating['stars']} ★ (${rating['count']})'),
              ),
            ),
          ]),
        );
      },
    );
  }
}

/// Compact spend summary shown above a buyer's order list.
class BuyerSummaryCard extends ConsumerWidget {
  const BuyerSummaryCard({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final s = ref.watch(orderSummaryProvider).valueOrNull;
    final currencies = ref.watch(currenciesProvider).value;
    if (s == null || s['role'] != 'BUYER' || (s['orders'] as num) == 0) return const SizedBox.shrink();
    return Card(
      margin: const EdgeInsets.all(12),
      child: Padding(
        padding: const EdgeInsets.all(14),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(l.totalSpent, style: Theme.of(context).textTheme.titleSmall),
          moneyLines(context, s['spent'] as Map?, currencies),
          const SizedBox(height: 4),
          Text('${s['completed']} ${l.completedOrders.toLowerCase()} · ${s['open']} ${l.openOrders.toLowerCase()}', style: Theme.of(context).textTheme.bodySmall),
        ]),
      ),
    );
  }
}
