import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../l10n/app_localizations.dart';
import '../requests/requests_repository.dart';
import 'earnings_screen.dart';
import 'order_detail_screen.dart';
import 'orders_repository.dart';

String orderStatusLabel(AppLocalizations l, String s) => switch (s) {
      'AWAITING_PAYMENT' => l.orderAwaitingPayment,
      'PAID' => l.orderPaid,
      'SHIPPED' => l.orderShipped,
      'DELIVERED' => l.orderDelivered,
      'COMPLETED' => l.orderCompleted,
      'DISPUTED' => l.orderDisputed,
      'CANCELLED' => l.statusCancelled,
      'REFUNDED' => l.orderRefunded,
      _ => s,
    };

/// Orders tab, shared by both sides: the server says which role the user has on each order.
class OrdersScreen extends ConsumerWidget {
  const OrdersScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final orders = ref.watch(ordersProvider);
    final currencies = ref.watch(currenciesProvider).value;
    return orders.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(ordersProvider), child: Text(l.retry))),
      data: (list) => list.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noOrders, textAlign: TextAlign.center)))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(ordersProvider),
              child: ListView(children: [
                const BuyerSummaryCard(),
                for (final o in list)
                  ListTile(
                    title: Text(o['title'] as String? ?? l.tabOrders, maxLines: 1, overflow: TextOverflow.ellipsis),
                    subtitle: Text('${orderStatusLabel(l, o['status'] as String)} · ${formatMinor('${o['buyerTotalMinor']}', o['buyerCurrency'] as String, exponentFor(currencies, o['buyerCurrency'] as String))}'),
                    trailing: const Icon(Icons.chevron_right),
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: o['id'] as String)));
                      ref.invalidate(ordersProvider);
                    },
                  ),
              ]),
            ),
    );
  }
}
