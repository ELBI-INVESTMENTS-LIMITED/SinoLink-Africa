import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../home/buyer_home_screen.dart' show orderTone;
import '../profile/profile_repository.dart' show Json;
import '../requests/requests_repository.dart';
import 'orders_repository.dart';
import 'orders_screen.dart' show orderStatusLabel;
import 'receipt.dart';

/// Orders that have been paid, and so have a receipt. An order still awaiting payment or cancelled has none.
const _receiptStatuses = {'PAID', 'SHIPPED', 'DELIVERED', 'COMPLETED', 'DISPUTED', 'REFUNDED'};

List<Json> receiptable(List<Json> orders) => [for (final o in orders) if (_receiptStatuses.contains(o['status'])) o];

/// Statements and receipts (design BA-21): each paid order with its status, amount and a receipt to open as a PDF.
class StatementsScreen extends ConsumerStatefulWidget {
  const StatementsScreen({super.key});

  @override
  ConsumerState<StatementsScreen> createState() => _StatementsScreenState();
}

class _StatementsScreenState extends ConsumerState<StatementsScreen> {
  String? _opening;
  bool _failed = false;

  Future<void> _open(String id) async {
    setState(() {
      _opening = id;
      _failed = false;
    });
    final ok = await openReceipt(ref, id);
    if (!mounted) return;
    setState(() {
      _opening = null;
      _failed = !ok;
    });
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final orders = ref.watch(ordersProvider);
    final currencies = ref.watch(currenciesProvider).value;
    return Scaffold(
      appBar: AppBar(title: Text(l.statements)),
      body: orders.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(ordersProvider), child: Text(l.retry))),
        data: (all) {
          final items = receiptable(all);
          if (items.isEmpty) return Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noStatementsYet, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))));
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (_failed) Padding(padding: const EdgeInsets.only(bottom: 12), child: Banner12(l.receiptFailed, tone: Tone.bad)),
            for (final o in items) ...[
              PCard(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Expanded(child: Text(o['title'] as String? ?? l.tabOrders, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16), maxLines: 2, overflow: TextOverflow.ellipsis)),
                    const SizedBox(width: 8),
                    StatusChip(orderStatusLabel(l, o['status'] as String), orderTone(o['status'] as String)),
                  ]),
                  const SizedBox(height: 6),
                  Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Expanded(child: Text('#${(o['reference'] as String?) ?? (o['id'] as String).substring(0, 8).toUpperCase()} · ${(o['createdAt'] as String).substring(0, 10)}', style: monoStyle(size: 13, color: AppColors.muted))),
                    const SizedBox(width: 12),
                    Text(formatMinor('${o['buyerTotalMinor']}', o['buyerCurrency'] as String, exponentFor(currencies, o['buyerCurrency'] as String)), style: monoStyle(size: 13)),
                  ]),
                  const SizedBox(height: 12),
                  OutlinedButton(
                    onPressed: _opening == null ? () => _open(o['id'] as String) : null,
                    style: OutlinedButton.styleFrom(minimumSize: const Size.fromHeight(44)),
                    child: _opening == o['id'] ? const SizedBox(height: 18, width: 18, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.receiptPdf),
                  ),
                ]),
              ),
              const SizedBox(height: 12),
            ],
          ]);
        },
      ),
    );
  }
}
