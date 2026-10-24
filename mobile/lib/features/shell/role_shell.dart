import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../kyc/kyc_screen.dart';
import '../profile/addresses_screen.dart';
import '../profile/profile_repository.dart';
import '../profile/profile_screen.dart';

class _Tab {
  const _Tab(this.icon, this.label);
  final IconData icon;
  final String Function(AppLocalizations) label;
}

/// One shell for every role; the tab set is what differs.
/// Buyers: requests, orders, messages, account. Providers: request inbox, quotes, orders, earnings, messages.
List<_Tab> _tabsFor(Role role) {
  if (role.isBuyer) {
    return [
      _Tab(Icons.search, (l) => l.tabRequests),
      _Tab(Icons.inventory_2_outlined, (l) => l.tabOrders),
      _Tab(Icons.chat_bubble_outline, (l) => l.tabMessages),
      _Tab(Icons.person_outline, (l) => l.tabAccount),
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
    final isAccount = _index == tabs.length - 1;
    return Scaffold(
      appBar: AppBar(title: Text(current.label(l))),
      body: isAccount ? _account(l) : Center(child: Text(l.comingSoon)),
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
