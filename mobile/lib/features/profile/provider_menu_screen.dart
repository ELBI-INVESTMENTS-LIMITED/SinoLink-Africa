import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../catalogue/catalogue_repository.dart';
import '../catalogue/my_listings_screen.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../auth/register_screen.dart' show roleLabel;
import '../chat/threads_screen.dart';
import '../kyc/kyc_screen.dart';
import '../logistics/earnings_screen.dart';
import '../notifications/notifications_screen.dart';
import '../quotes/my_quotes_screen.dart';
import 'profile_repository.dart';
import 'profile_screen.dart';
import 'reputation_screen.dart';
import 'settings_screen.dart';

/// The provider's "Me" tab (design PA menu): who they are, then one large row for each place they can go, and sign out.
class ProviderMenuScreen extends ConsumerWidget {
  const ProviderMenuScreen({super.key, required this.role});
  final Role role;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final profile = ref.watch(profileProvider).valueOrNull;
    final name = ((profile?['businessName'] as String?)?.isNotEmpty == true ? profile!['businessName'] : profile?['displayName']) as String? ?? '';
    final avatarUrl = profile?['avatarUrl'] as String?;

    Future<void> open(Widget screen) async {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => screen));
      ref.invalidate(profileProvider);
    }

    Widget page(String title, Widget body) => Scaffold(appBar: AppBar(title: Text(title)), body: body);

    final entries = <(String, IconData, VoidCallback)>[
      (l.myProfile, Icons.badge_outlined, () => open(ProfileScreen(role: role))),
      (l.verification, Icons.verified_user_outlined, () => open(const KycScreen())),
      // The catalogue is optional (FR-CAT) and for suppliers only.
      if (role == Role.supplier && ref.watch(catalogueEnabledProvider).valueOrNull == true) (l.myListings, Icons.storefront_outlined, () => open(const MyListingsScreen())),
      // Sourcing quotations and buyer chat belong to agents and suppliers; logistics partners quote on shipments instead.
      if (role != Role.logistics) (l.menuQuotations, Icons.request_quote_outlined, () => open(page(l.menuQuotations, const MyQuotesScreen()))),
      if (role != Role.logistics) (l.tabMessages, Icons.chat_bubble_outline, () => open(page(l.tabMessages, const ThreadsScreen()))),
      if (role == Role.logistics) (l.earnings, Icons.account_balance_wallet_outlined, () => open(const EarningsScreen())),
      (l.notifications, Icons.notifications_outlined, () => open(NotificationsScreen(role: role))),
      (l.menuReputation, Icons.star_outline_rounded, () => open(const ReputationScreen())),
      (l.settings, Icons.settings_outlined, () => open(SettingsScreen(role: role))),
    ];

    return ListView(padding: const EdgeInsets.all(16), children: [
      PCard(
        onTap: () => open(ProfileScreen(role: role)),
        child: Row(children: [
          CircleAvatar(
            radius: 28,
            backgroundColor: AppColors.tint,
            foregroundImage: avatarUrl == null ? null : NetworkImage(avatarUrl),
            child: Text(name.isEmpty ? '' : name.characters.first.toUpperCase(), style: displayStyle(22, color: AppColors.primaryDark)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700), maxLines: 1, overflow: TextOverflow.ellipsis),
              const SizedBox(height: 6),
              Align(alignment: Alignment.centerLeft, child: StatusChip(roleLabel(l, role), Tone.ok)),
            ]),
          ),
        ]),
      ),
      const SizedBox(height: 14),
      for (final (label, icon, onTap) in entries) ...[
        Material(
          color: Colors.white,
          shape: RoundedRectangleBorder(borderRadius: BorderRadius.circular(14), side: const BorderSide(color: AppColors.border)),
          clipBehavior: Clip.antiAlias,
          child: InkWell(
            onTap: onTap,
            child: ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 56),
              child: Padding(
                padding: const EdgeInsets.symmetric(horizontal: 16),
                child: Row(children: [
                  Icon(icon, color: AppColors.text2),
                  const SizedBox(width: 14),
                  Expanded(child: Text(label, style: const TextStyle(fontSize: 16, fontWeight: FontWeight.w600))),
                  const Icon(Icons.chevron_right, color: AppColors.muted),
                ]),
              ),
            ),
          ),
        ),
        const SizedBox(height: 10),
      ],
      const SizedBox(height: 6),
      OutlinedButton(
        onPressed: () => ref.read(authProvider.notifier).signOut(),
        style: OutlinedButton.styleFrom(foregroundColor: AppColors.error, side: const BorderSide(color: AppColors.error, width: 2)),
        child: Text(l.signOut),
      ),
    ]);
  }
}
