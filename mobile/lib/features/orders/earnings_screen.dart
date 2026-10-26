import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../notifications/notifications_repository.dart';
import '../profile/profile_repository.dart';
import '../requests/requests_repository.dart';

/// "Amount per currency" lines, because totals in different currencies must never be added together.
Widget moneyLines(BuildContext context, Map? amounts, List<Json>? currencies) {
  final entries = (amounts ?? {}).entries.toList();
  if (entries.isEmpty) return Text('—', style: monoStyle(size: 20, weight: FontWeight.w700));
  return Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
    for (final e in entries)
      Text(formatMinor('${e.value}', e.key as String, exponentFor(currencies, e.key as String)), style: monoStyle(size: 20, weight: FontWeight.w700)),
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
            Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Expanded(child: _Money(label: l.pendingPayout, child: moneyLines(context, s['pending'] as Map?, currencies))),
              const SizedBox(width: 12),
              Expanded(child: _Money(label: l.paidOut, child: moneyLines(context, s['paid'] as Map?, currencies))),
            ]),
            const SizedBox(height: 12),
            Row(children: [
              Expanded(child: _Count(label: l.completedOrders, value: '${s['completed']}')),
              const SizedBox(width: 12),
              Expanded(child: _Count(label: l.openOrders, value: '${s['open']}')),
            ]),
            const SizedBox(height: 12),
            PCard(
              child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                Text(l.yourRating, style: const TextStyle(fontWeight: FontWeight.w600)),
                Text(rating == null || rating['stars'] == null ? l.noRatingsYet : '${rating['stars']} ★ (${rating['count']})', style: const TextStyle(color: AppColors.muted)),
              ]),
            ),
          ]),
        );
      },
    );
  }
}

class _Money extends StatelessWidget {
  const _Money({required this.label, required this.child});
  final String label;
  final Widget child;

  @override
  Widget build(BuildContext context) => PCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
          const SizedBox(height: 4),
          child,
        ]),
      );
}

class _Count extends StatelessWidget {
  const _Count({required this.label, required this.value});
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) => PCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(label, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
          const SizedBox(height: 2),
          Text(value, style: displayStyle(28)),
        ]),
      );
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
    return Padding(
      padding: const EdgeInsets.only(bottom: 12),
      child: PCard(
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Text(l.totalSpent, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
          const SizedBox(height: 4),
          moneyLines(context, s['spent'] as Map?, currencies),
          const SizedBox(height: 4),
          Text('${s['completed']} ${l.completedOrders.toLowerCase()} · ${s['open']} ${l.openOrders.toLowerCase()}', style: const TextStyle(fontSize: 13, color: AppColors.muted)),
        ]),
      ),
    );
  }
}
