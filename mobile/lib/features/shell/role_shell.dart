import 'dart:async';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../chat/threads_screen.dart';
import '../home/buyer_home_screen.dart';
import '../kyc/kyc_screen.dart';
import '../notifications/notifications_repository.dart';
import '../notifications/notifications_screen.dart';
import '../orders/earnings_screen.dart';
import '../orders/orders_screen.dart';
import '../profile/addresses_screen.dart';
import '../profile/profile_repository.dart';
import '../profile/profile_home_screen.dart';
import '../profile/profile_screen.dart';
import '../quotes/inbox_screen.dart';
import '../quotes/my_quotes_screen.dart';
import '../requests/request_list_screen.dart';

class _Tab {
  const _Tab(this.icon, this.label);
  final IconData icon;
  final String Function(AppLocalizations) label;
}

/// One shell for every role; the tab set is what differs.
/// Buyers (design): home, requests, orders, messages, profile. Providers: request inbox, quotes, orders, earnings, account.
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
  return [
    _Tab(Icons.inbox_outlined, (l) => l.tabInbox),
    _Tab(Icons.request_quote_outlined, (l) => l.tabQuotes),
    _Tab(Icons.inventory_2_outlined, (l) => l.tabOrders),
    _Tab(Icons.payments_outlined, (l) => l.tabEarnings),
    _Tab(Icons.person_outline, (l) => l.tabAccount),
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
    if (index == count - 1) return _account(l);
    return switch (index) {
      0 => const InboxScreen(),
      1 => const MyQuotesScreen(),
      2 => const OrdersScreen(),
      3 => const EarningsScreen(),
      _ => Center(child: Text(l.comingSoon)),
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

  Widget _account(AppLocalizations l) {
    void open(Widget w) => Navigator.of(context).push(MaterialPageRoute(builder: (_) => w));
    return ListView(children: [
      ListTile(leading: const Icon(Icons.badge_outlined), title: Text(l.myProfile), onTap: () => open(ProfileScreen(role: widget.role))),
      if (widget.role.isBuyer)
        ListTile(leading: const Icon(Icons.place_outlined), title: Text(l.addresses), onTap: () => open(const AddressesScreen())),
      if (widget.role.isProvider)
        ListTile(leading: const Icon(Icons.verified_user_outlined), title: Text(l.verification), onTap: () => open(const KycScreen())),
      ListTile(leading: const Icon(Icons.logout), title: Text(l.signOut), onTap: () => ref.read(authProvider.notifier).signOut()),
    ]);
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
    final ownHeader = widget.role.isBuyer && _index == 0;
    return Scaffold(
      appBar: ownHeader ? null : AppBar(title: Text(widget.role.isBuyer && _index == 1 ? l.myRequests : current.label(l)), actions: [
        _bell(l),
        // Providers have no Messages tab, so conversations open from here.
        if (widget.role.isProvider)
          IconButton(
            icon: const Icon(Icons.chat_bubble_outline),
            tooltip: l.tabMessages,
            onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => Scaffold(appBar: AppBar(title: Text(l.tabMessages)), body: const ThreadsScreen()))),
          ),
      ]),
      body: _body(l, _index, tabs.length),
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
