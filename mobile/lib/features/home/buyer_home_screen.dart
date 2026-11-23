import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../catalogue/catalogue_repository.dart';
import '../catalogue/catalogue_screen.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../notifications/notifications_repository.dart';
import '../orders/order_detail_screen.dart';
import '../orders/orders_repository.dart';
import '../orders/orders_screen.dart';
import 'landed_cost_screen.dart';

export '../orders/orders_screen.dart' show orderTone;
import '../profile/profile_repository.dart';
import '../requests/request_detail_screen.dart';
import '../requests/request_list_screen.dart' show requestChip;
import '../requests/request_wizard_screen.dart';
import '../requests/requests_repository.dart';

const _finishedOrder = {'COMPLETED', 'CANCELLED', 'REFUNDED'};

/// What needs the buyer's decision, worked out from their own requests and orders.
class HomeSummary {
  const HomeSummary({required this.activeOrders, required this.quotationsWaiting, this.attention, this.activeOrder});
  final int activeOrders;
  final int quotationsWaiting;

  /// The open request with the most quotations waiting, if any.
  final Json? attention;

  /// The most recent order still in progress, if any.
  final Json? activeOrder;

  factory HomeSummary.of(List<Json> requests, List<Json> orders) {
    int quotes(Json r) => ((r['_count'] as Map?)?['quotations'] as num?)?.toInt() ?? 0;
    final open = [for (final r in requests) if (r['status'] == 'OPEN') r];
    final withQuotes = [for (final r in open) if (quotes(r) > 0) r]..sort((a, b) => quotes(b).compareTo(quotes(a)));
    final active = [for (final o in orders) if (!_finishedOrder.contains(o['status'])) o];
    return HomeSummary(
      activeOrders: active.length,
      quotationsWaiting: open.fold(0, (sum, r) => sum + quotes(r)),
      attention: withQuotes.isEmpty ? null : withQuotes.first,
      activeOrder: active.isEmpty ? null : active.first,
    );
  }
}

/// Home for buyers (design BA-05): a dark header with the one call to act, then only what waits on the buyer.
class BuyerHomeScreen extends ConsumerWidget {
  const BuyerHomeScreen({super.key, required this.onOpenNotifications, required this.onRequestSubmitted});
  final VoidCallback onOpenNotifications;

  /// Called after a request is submitted, so the app can take the buyer to My requests.
  final VoidCallback onRequestSubmitted;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final requests = ref.watch(myRequestsProvider);
    final orders = ref.watch(ordersProvider);
    final unread = ref.watch(unreadCountProvider).valueOrNull ?? 0;
    final name = ((ref.watch(profileProvider).valueOrNull?['displayName'] as String?) ?? '').trim().split(' ').first;
    final summary = requests.hasValue && orders.hasValue ? HomeSummary.of(requests.value!, orders.value!) : null;
    final failed = requests.hasError || orders.hasError;

    Future<void> refresh() async {
      ref.invalidate(myRequestsProvider);
      ref.invalidate(ordersProvider);
      await Future.wait([ref.read(myRequestsProvider.future).catchError((_) => <Json>[]), ref.read(ordersProvider.future).catchError((_) => <Json>[])]);
    }

    return Column(children: [
      Container(
        width: double.infinity,
        color: Colors.white,
        padding: EdgeInsets.fromLTRB(20, MediaQuery.paddingOf(context).top + 14, 12, 16),
        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Row(children: [
            Expanded(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                if (name.isNotEmpty) Text(l.homeGreeting(name), style: const TextStyle(fontSize: 15, color: AppColors.muted)),
                const SizedBox(height: 2),
                Text(l.homeQuestion, style: displayStyle(24)),
              ]),
            ),
            IconButton(
              tooltip: l.notifications,
              onPressed: onOpenNotifications,
              icon: Badge(
                isLabelVisible: unread > 0,
                backgroundColor: AppColors.orange,
                textColor: AppColors.text,
                label: Text(unread > 99 ? '99+' : '$unread'),
                child: const Icon(Icons.notifications_outlined, color: AppColors.navy, size: 28),
              ),
            ),
          ]),
          const SizedBox(height: 14),
          NavyCard(
            padding: const EdgeInsets.all(14),
            child: Row(children: [
              const IconTile(Icons.verified_user_outlined, bg: Color(0x33FFFFFF), fg: Colors.white, size: 42),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(l.homeEscrowTitle, style: const TextStyle(color: Colors.white, fontWeight: FontWeight.w700, fontSize: 16)),
                  const SizedBox(height: 2),
                  Text(l.homeEscrowBody, style: const TextStyle(color: AppColors.onNavyMuted, fontSize: 13.5, height: 1.35)),
                ]),
              ),
            ]),
          ),
          const SizedBox(height: 12),
          FilledButton(
            onPressed: () async {
              final submitted = await Navigator.of(context).push<bool>(MaterialPageRoute(builder: (_) => const RequestWizardScreen()));
              ref.invalidate(myRequestsProvider);
              if (submitted == true) onRequestSubmitted();
            },
            style: FilledButton.styleFrom(
              backgroundColor: AppColors.orange,
              foregroundColor: AppColors.navyDeep,
              minimumSize: const Size.fromHeight(70),
              padding: const EdgeInsets.all(14),
              shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(18)),
            ),
            child: Row(children: [
              const IconTile(Icons.add, bg: Colors.white, fg: AppColors.orangeText, size: 42),
              const SizedBox(width: 12),
              Expanded(
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, mainAxisSize: MainAxisSize.min, children: [
                  Text(l.newRequest, style: const TextStyle(color: AppColors.navyDeep, fontWeight: FontWeight.w800, fontSize: 18)),
                  Text(l.homeNewRequestHint, style: const TextStyle(color: AppColors.orangeText, fontSize: 13.5, fontWeight: FontWeight.w500)),
                ]),
              ),
              const Icon(Icons.arrow_forward, color: AppColors.navyDeep),
            ]),
          ),
          const SizedBox(height: 10),
          OutlinedButton.icon(
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => LandedCostScreen(currency: (ref.read(profileProvider).valueOrNull?['preferredCurrency'] as String?) ?? 'USD'))),
            icon: const Icon(Icons.calculate_outlined),
            label: Text(l.landedOpen),
          ),
          if (ref.watch(catalogueEnabledProvider).valueOrNull == true) ...[
            const SizedBox(height: 10),
            OutlinedButton.icon(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const CatalogueScreen())),
              icon: const Icon(Icons.storefront_outlined),
              label: Text(l.browseCatalogue),
            ),
          ],
        ]),
      ),
      Expanded(
        child: RefreshIndicator(
          onRefresh: refresh,
          child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
            if (summary == null && !failed) const Padding(padding: EdgeInsets.only(top: 40), child: Center(child: CircularProgressIndicator()))
            else if (summary == null)
              Padding(padding: const EdgeInsets.only(top: 24), child: Center(child: Text(l.tryAgainLater, style: const TextStyle(color: AppColors.muted))))
            else ...[
              Row(children: [
                Expanded(child: _Stat(label: l.activeOrders, value: summary.activeOrders, icon: Icons.local_shipping_outlined, bg: AppColors.infoTint, fg: AppColors.info)),
                const SizedBox(width: 12),
                Expanded(child: _Stat(label: l.quotationsWaiting, value: summary.quotationsWaiting, icon: Icons.request_quote_outlined, bg: AppColors.orangeTint, fg: AppColors.orangeText)),
              ]),
              const SizedBox(height: 14),
              Eyebrow(l.needsAttention),
              const SizedBox(height: 8),
              if (summary.attention != null)
                _AttentionCard(request: summary.attention!)
              else
                PCard(child: Text(requests.value!.isEmpty ? l.noRequestsYet : l.nothingWaiting, style: const TextStyle(color: AppColors.muted))),
              if (summary.activeOrder != null) ...[
                const SizedBox(height: 14),
                Eyebrow(l.activeOrder),
                const SizedBox(height: 8),
                _OrderCard(order: summary.activeOrder!),
              ],
              // The latest few requests (design BA-05), newest first, so the buyer can pick up where they left off.
              if (requests.value!.isNotEmpty) ...[
                const SizedBox(height: 14),
                Eyebrow(l.recentRequests),
                const SizedBox(height: 8),
                for (final r in requests.value!.take(3)) ...[_RecentRequestCard(request: r), const SizedBox(height: 10)],
              ],
            ],
          ]),
        ),
      ),
    ]);
  }
}

class _Stat extends StatelessWidget {
  const _Stat({required this.label, required this.value, required this.icon, required this.bg, required this.fg});
  final String label;
  final int value;
  final IconData icon;
  final Color bg;
  final Color fg;

  @override
  Widget build(BuildContext context) => Container(
        padding: const EdgeInsets.all(14),
        decoration: BoxDecoration(color: bg, borderRadius: BorderRadius.circular(16)),
        child: Row(children: [
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(label, style: TextStyle(fontSize: 13.5, color: fg, fontWeight: FontWeight.w600)),
              const SizedBox(height: 2),
              Text('$value', style: displayStyle(30, color: AppColors.text)),
            ]),
          ),
          Icon(icon, color: fg, size: 28),
        ]),
      );
}

class _AttentionCard extends ConsumerWidget {
  const _AttentionCard({required this.request});
  final Json request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final count = ((request['_count'] as Map)['quotations'] as num).toInt();
    return PCard(
      borderColor: AppColors.orange,
      borderWidth: 2,
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestDetailScreen(id: request['id'] as String)));
        ref.invalidate(myRequestsProvider);
      },
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        StatusChip(l.quotationsReceived(count), Tone.warn),
        const SizedBox(height: 8),
        Text(request['title'] as String, style: Theme.of(context).textTheme.titleMedium),
        const SizedBox(height: 4),
        Text(l.compareHint, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
      ]),
    );
  }
}

class _RecentRequestCard extends ConsumerWidget {
  const _RecentRequestCard({required this.request});
  final Json request;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final (label, tone) = requestChip(l, request);
    return PCard(
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestDetailScreen(id: request['id'] as String)));
        ref.invalidate(myRequestsProvider);
      },
      child: Row(children: [
        Expanded(child: Text(request['title'] as String, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
        const SizedBox(width: 8),
        StatusChip(label, tone),
      ]),
    );
  }
}

class _OrderCard extends ConsumerWidget {
  const _OrderCard({required this.order});
  final Json order;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final status = order['status'] as String;
    final id = (order['reference'] as String?) ?? (order['id'] as String).substring(0, 8).toUpperCase();
    return PCard(
      onTap: () async {
        await Navigator.of(context).push(MaterialPageRoute(builder: (_) => OrderDetailScreen(id: order['id'] as String)));
        ref.invalidate(ordersProvider);
      },
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
          Expanded(child: Text(order['title'] as String? ?? l.tabOrders, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
          const SizedBox(width: 8),
          StatusChip(orderStatusLabel(l, status), orderTone(status)),
        ]),
        const SizedBox(height: 8),
        Text('#$id', style: monoStyle(size: 13, color: AppColors.muted)),
      ]),
    );
  }
}
