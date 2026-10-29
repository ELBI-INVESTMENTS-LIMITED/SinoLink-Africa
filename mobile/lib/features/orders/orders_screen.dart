import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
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

/// Tone of an order's status chip (design: colour, dot and label together).
Tone orderTone(String status) => switch (status) {
      'AWAITING_PAYMENT' => Tone.warn,
      'PAID' || 'SHIPPED' => Tone.info,
      'DELIVERED' || 'COMPLETED' => Tone.ok,
      'DISPUTED' => Tone.bad,
      _ => Tone.mute,
    };

/// What the person looking at this order has to do next, if anything (design: "the next action is called out").
String? orderNextAction(AppLocalizations l, {required bool buyer, required String status}) => buyer
    ? switch (status) {
        'AWAITING_PAYMENT' => l.actionPay,
        'SHIPPED' => l.actionConfirmReceipt,
        'DELIVERED' => l.actionRelease,
        _ => null,
      }
    : switch (status) {
        'PAID' => l.actionShip,
        'SHIPPED' => l.actionTrack,
        _ => null,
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
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noOrders, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(ordersProvider),
              child: ListView(padding: const EdgeInsets.all(16), children: [
                const BuyerSummaryCard(),
                for (final o in list) ...[
                  Builder(builder: (context) {
                    final status = o['status'] as String;
                    final action = orderNextAction(l, buyer: o['role'] == 'BUYER', status: status);
                    final id = (o['id'] as String).substring(0, 8).toUpperCase();
                    return PCard(
                      borderColor: action != null ? AppColors.amber : AppColors.border,
                      borderWidth: action != null ? 1.5 : 1,
                      onTap: () async {
                        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: o['id'] as String)));
                        ref.invalidate(ordersProvider);
                      },
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(o['title'] as String? ?? l.tabOrders, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis),
                        const SizedBox(height: 8),
                        Row(children: [
                          StatusChip(orderStatusLabel(l, status), orderTone(status)),
                          if (action != null) ...[
                            const SizedBox(width: 10),
                            Expanded(child: Text(action, style: const TextStyle(fontSize: 14, color: AppColors.amberText, fontWeight: FontWeight.w600), maxLines: 2, overflow: TextOverflow.ellipsis)),
                          ],
                        ]),
                        const SizedBox(height: 8),
                        Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                          Text('#$id', style: monoStyle(size: 13, color: AppColors.muted)),
                          Text(formatMinor('${o['buyerTotalMinor']}', o['buyerCurrency'] as String, exponentFor(currencies, o['buyerCurrency'] as String)), style: monoStyle(size: 13)),
                        ]),
                      ]),
                    );
                  }),
                  const SizedBox(height: 12),
                ],
              ]),
            ),
    );
  }
}
