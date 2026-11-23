import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart' show Json;
import '../requests/requests_repository.dart';
import 'earnings_screen.dart';
import 'order_detail_screen.dart';
import 'orders_repository.dart';

String orderStatusLabel(AppLocalizations l, String s) => switch (s) {
      'AWAITING_PAYMENT' => l.orderAwaitingPayment,
      'PAID' => l.orderPaid,
      'PURCHASED' => l.orderPurchased,
      'INSPECTION' => l.orderInspection,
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

enum OrderStatusFilter { all, active, completed, cancelled }

enum OrderDateFilter { any, last30, last90 }

const _endedBad = {'CANCELLED', 'REFUNDED'};

/// Status and date filters for the orders list (FR-ORD-06). Active is everything not yet finished, including disputes.
List<Json> filterOrders(List<Json> orders, OrderStatusFilter status, OrderDateFilter date, {DateTime? now}) {
  final since = switch (date) {
    OrderDateFilter.any => null,
    OrderDateFilter.last30 => (now ?? DateTime.now()).subtract(const Duration(days: 30)),
    OrderDateFilter.last90 => (now ?? DateTime.now()).subtract(const Duration(days: 90)),
  };
  bool statusOk(String st) => switch (status) {
        OrderStatusFilter.all => true,
        OrderStatusFilter.active => st != 'COMPLETED' && !_endedBad.contains(st),
        OrderStatusFilter.completed => st == 'COMPLETED',
        OrderStatusFilter.cancelled => _endedBad.contains(st),
      };
  return [
    for (final o in orders)
      if (statusOk(o['status'] as String) && (since == null || DateTime.parse(o['createdAt'] as String).isAfter(since))) o,
  ];
}

/// Orders tab, shared by both sides: the server says which role the user has on each order.
class OrdersScreen extends ConsumerStatefulWidget {
  const OrdersScreen({super.key});

  @override
  ConsumerState<OrdersScreen> createState() => _OrdersScreenState();
}

class _OrdersScreenState extends ConsumerState<OrdersScreen> {
  OrderStatusFilter _status = OrderStatusFilter.all;
  OrderDateFilter _date = OrderDateFilter.any;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final orders = ref.watch(ordersProvider);
    final currencies = ref.watch(currenciesProvider).value;
    return orders.when(
      loading: () => const Center(child: CircularProgressIndicator()),
      error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(ordersProvider), child: Text(l.retry))),
      data: (all) => all.isEmpty
          ? Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.noOrders, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))))
          : RefreshIndicator(
              onRefresh: () async => ref.invalidate(ordersProvider),
              child: ListView(padding: const EdgeInsets.all(16), children: [
                const BuyerSummaryCard(),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final (f, label) in [(OrderStatusFilter.all, l.filterAll), (OrderStatusFilter.active, l.filterActive), (OrderStatusFilter.completed, l.orderCompleted), (OrderStatusFilter.cancelled, l.filterCancelled)])
                    Pill(label: label, selected: _status == f, onTap: () => setState(() => _status = f)),
                ]),
                const SizedBox(height: 8),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  for (final (f, label) in [(OrderDateFilter.any, l.dateAny), (OrderDateFilter.last30, l.dateLast30), (OrderDateFilter.last90, l.dateLast90)])
                    Pill(label: label, selected: _date == f, onTap: () => setState(() => _date = f)),
                ]),
                const SizedBox(height: 14),
                if (filterOrders(all, _status, _date).isEmpty) Padding(padding: const EdgeInsets.all(24), child: Text(l.noOrdersMatch, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))),
                for (final o in filterOrders(all, _status, _date)) ...[
                  Builder(builder: (context) {
                    final status = o['status'] as String;
                    final action = orderNextAction(l, buyer: o['role'] == 'BUYER', status: status);
                    final id = (o['reference'] as String?) ?? (o['id'] as String).substring(0, 8).toUpperCase();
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
