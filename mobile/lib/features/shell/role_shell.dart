import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../auth/auth_controller.dart' show dioProvider, offlineQueueProvider, onlineProvider;
import '../requests/requests_repository.dart' show myRequestsProvider;
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import '../chat/threads_screen.dart';
import '../home/buyer_home_screen.dart';
import '../logistics/jobs_screen.dart';
import '../logistics/logistics_requests_screen.dart';
import '../notifications/notifications_repository.dart';
import '../notifications/notifications_screen.dart';
import '../orders/earnings_screen.dart';
import '../orders/orders_screen.dart';
import '../profile/profile_repository.dart';
import '../profile/profile_home_screen.dart';
import '../profile/provider_menu_screen.dart';
import '../profile/profile_screen.dart';
import '../quotes/inbox_screen.dart';
import '../requests/request_list_screen.dart';

class _Tab {
  const _Tab(this.icon, this.label);
  final IconData icon;
  final String Function(AppLocalizations) label;
}

/// One shell for every role; the tab set is what differs.
/// Buyers (design): home, requests, orders, messages, profile. Providers (design): inbox, orders, earnings, me.
List<_Tab> _tabsFor(Role role) {
  if (role.isBuyer) {
    return [
      _Tab(Icons.home_outlined, (l) => l.tabHome),
      _Tab(Icons.description_outlined, (l) => l.tabRequests),
      _Tab(Icons.inventory_2_outlined, (l) => l.tabOrders),
      _Tab(Icons.chat_bubble_outline, (l) => l.tabMessages),
      _Tab(Icons.person_outline, (l) => l.tabProfile),
    ];
  }
  // Logistics partners (design PA-12): shipment requests to quote on, the shipments assigned to them, and their menu.
  if (role == Role.logistics) {
    return [
      _Tab(Icons.local_shipping_outlined, (l) => l.tabRequests),
      _Tab(Icons.assignment_outlined, (l) => l.tabJobs),
      _Tab(Icons.person_outline, (l) => l.tabMe),
    ];
  }
  return [
    _Tab(Icons.inbox_outlined, (l) => l.tabInbox),
    _Tab(Icons.inventory_2_outlined, (l) => l.tabOrders),
    _Tab(Icons.bar_chart_rounded, (l) => l.tabEarnings),
    _Tab(Icons.person_outline, (l) => l.tabMe),
  ];
}

class RoleShell extends ConsumerStatefulWidget {
  const RoleShell({super.key, required this.role});
  final Role role;

  @override
  ConsumerState<RoleShell> createState() => _RoleShellState();
}

class _RoleShellState extends ConsumerState<RoleShell> {
  int _index = 0;
  Timer? _poll;

  @override
  void initState() {
    super.initState();
    // Push is not wired yet, so keep the bell fresh by asking now and then.
    _poll = Timer.periodic(const Duration(seconds: 60), (_) => ref.invalidate(unreadCountProvider));
    // Anything kept on the phone while offline goes out now if the connection is there (NFR-USA-02).
    Future.microtask(_flushOffline);
  }

  Future<void> _flushOffline() async {
    final sent = await ref.read(offlineQueueProvider).flush(ref.read(dioProvider));
    if (sent > 0) ref.invalidate(myRequestsProvider);
  }

  @override
  void dispose() {
    _poll?.cancel();
    super.dispose();
  }

  /// Real screens where they exist; the rest stay placeholders until their phase.
  Widget _body(AppLocalizations l, int index, int count) {
    if (widget.role.isBuyer) {
      return switch (index) {
        0 => BuyerHomeScreen(onOpenNotifications: _openNotifications, onRequestSubmitted: () => setState(() => _index = 1)),
        1 => const RequestListScreen(),
        2 => const OrdersScreen(),
        3 => const ThreadsScreen(),
        _ => ProfileHomeScreen(role: widget.role),
      };
    }
    if (widget.role == Role.logistics) {
      return switch (index) {
        0 => const LogisticsRequestsScreen(),
        1 => const JobsScreen(),
        _ => ProviderMenuScreen(role: widget.role),
      };
    }
    return switch (index) {
      0 => InboxScreen(role: widget.role, onOpenNotifications: _openNotifications),
      1 => const OrdersScreen(),
      2 => const EarningsScreen(),
      _ => ProviderMenuScreen(role: widget.role),
    };
  }

  Future<void> _openNotifications() async {
    await Navigator.of(context).push(MaterialPageRoute(builder: (_) => NotificationsScreen(role: widget.role)));
    ref.invalidate(unreadCountProvider);
  }

  /// Notification bell with the unread count. Refreshes when a chat message arrives or the user comes back from the list.
  Widget _bell(AppLocalizations l) {
    final unread = ref.watch(unreadCountProvider).valueOrNull ?? 0;
    return IconButton(
      tooltip: l.notifications,
      icon: Badge(isLabelVisible: unread > 0, label: Text(unread > 99 ? '99+' : '$unread'), child: const Icon(Icons.notifications_outlined)),
      onPressed: _openNotifications,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    // First run: nothing else is useful until the user has a profile.
    final profile = ref.watch(profileProvider);
    if (profile.isLoading) return const Scaffold(body: Center(child: CircularProgressIndicator()));
    if (profile.hasError) {
      return Scaffold(body: Center(child: TextButton(onPressed: () => ref.invalidate(profileProvider), child: Text(l.retry))));
    }
    if (profile.value == null) return ProfileScreen(role: widget.role, onboarding: true);
    final tabs = _tabsFor(widget.role);
    final current = tabs[_index];
    // The buyer's Home draws its own dark header with the bell and the new-request action.
    final ownHeader = _index == 0 && widget.role != Role.logistics;
    return Scaffold(
      appBar: ownHeader ? null : AppBar(title: Text(widget.role.isBuyer && _index == 1 ? l.myRequests : current.label(l)), actions: [
        _bell(l),
      ]),
      body: Column(children: [
        if (!ref.watch(onlineProvider))
          Material(
            color: AppColors.errorTint,
            child: Padding(
              padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 8),
              child: Row(children: [
                const Icon(Icons.cloud_off_outlined, size: 18, color: AppColors.error),
                const SizedBox(width: 8),
                Expanded(child: Text(l.offlineBanner, style: const TextStyle(fontSize: 14, color: AppColors.error, fontWeight: FontWeight.w600))),
              ]),
            ),
          ),
        Expanded(child: _body(l, _index, tabs.length)),
      ]),
      bottomNavigationBar: NavigationBar(
        selectedIndex: _index,
        onDestinationSelected: (i) => setState(() => _index = i),
        destinations: [
          for (final t in tabs) NavigationDestination(icon: Icon(t.icon), label: t.label(l)),
        ],
      ),
    );
  }
}
