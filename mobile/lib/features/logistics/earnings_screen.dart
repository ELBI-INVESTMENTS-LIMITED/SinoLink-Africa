import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:intl/intl.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../requests/requests_repository.dart';
import 'logistics_repository.dart';

/// A logistics partner's freight earnings: what is waiting to be paid, what has been paid, and each payout with its
/// reference once finance has sent it. Freight is released when the order completes.
class EarningsScreen extends ConsumerWidget {
  const EarningsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final earnings = ref.watch(partnerEarningsProvider);
    final currencies = ref.watch(currenciesProvider).valueOrNull;
    final locale = Localizations.localeOf(context).languageCode;
    String money(String minor, String cur) => formatMinor(minor, cur, exponentFor(currencies, cur));
    String totals(Object? m) {
      final map = m is Map ? m : const {};
      return map.isEmpty ? '-' : [for (final e in map.entries) money('${e.value}', e.key as String)].join(' · ');
    }

    Widget total(String label, Object? value, {required IconData icon, required Color bg, required Color fg}) => Expanded(
          child: Container(
            padding: const EdgeInsets.all(14),
            decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(16)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Row(children: [Icon(icon, color: fg, size: 20), const SizedBox(width: 6), Expanded(child: Text(label, style: TextStyle(color: fg, fontWeight: FontWeight.w600)))]),
              const SizedBox(height: 8),
              Text(totals(value), style: monoStyle(size: 16, weight: FontWeight.w700)),
            ]),
          ),
        );

    return Scaffold(
      appBar: AppBar(title: Text(l.earnings)),
      body: earnings.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(partnerEarningsProvider), child: Text(l.retry))),
        data: (e) {
          final items = [for (final x in e['items'] as List) Map<String, dynamic>.from(x as Map)];
          return RefreshIndicator(
            onRefresh: () async => ref.invalidate(partnerEarningsProvider),
            child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
              NavyCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(children: [
                    const Icon(Icons.hourglass_top, color: AppColors.orange, size: 18),
                    const SizedBox(width: 8),
                    Text(l.earningsPending, style: const TextStyle(color: AppColors.onNavyMuted, fontWeight: FontWeight.w600)),
                  ]),
                  const SizedBox(height: 6),
                  Text(totals(e['pending']), style: monoStyle(size: 30, color: Colors.white, weight: FontWeight.w700)),
                  const SizedBox(height: 8),
                  Text(l.earningsHint, style: const TextStyle(fontSize: 13, color: AppColors.onNavyMuted, height: 1.35)),
                ]),
              ),
              const SizedBox(height: 12),
              Row(children: [total(l.earningsPaid, e['paid'], icon: Icons.check_circle_outline, bg: AppColors.tint, fg: AppColors.primaryDark)]),
              const SizedBox(height: 12),
              if (items.isEmpty) Padding(padding: const EdgeInsets.all(24), child: Text(l.earningsEmpty, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))),
              for (final i in items) ...[
                PCard(
                  child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    IconTile(i['status'] == 'PAID' ? Icons.account_balance_outlined : Icons.local_shipping_outlined, bg: i['status'] == 'PAID' ? AppColors.tint : AppColors.orangeTint, fg: i['status'] == 'PAID' ? AppColors.primary : AppColors.orangeText),
                    const SizedBox(width: 12),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(l.earningsOrder(i['orderRef'] as String), style: const TextStyle(fontWeight: FontWeight.w700)),
                        const SizedBox(height: 4),
                        Text(DateFormat.yMMMd(locale).format(DateTime.parse(i['createdAt'] as String).toLocal()), style: const TextStyle(fontSize: 13, color: AppColors.muted)),
                        if (i['reference'] != null) Text(l.earningsReference(i['reference'] as String), style: const TextStyle(fontSize: 13, color: AppColors.muted)),
                      ]),
                    ),
                    Column(crossAxisAlignment: CrossAxisAlignment.end, children: [
                      Text(money('${i['amountMinor']}', i['currency'] as String), style: monoStyle(size: 15, weight: FontWeight.w700)),
                      const SizedBox(height: 4),
                      StatusChip(i['status'] == 'PAID' ? l.earningsPaid : l.earningsPending, i['status'] == 'PAID' ? Tone.ok : Tone.warn),
                    ]),
                  ]),
                ),
                const SizedBox(height: 10),
              ],
            ]),
          );
        },
      ),
    );
  }
}
