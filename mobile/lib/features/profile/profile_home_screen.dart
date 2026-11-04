import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../auth/register_screen.dart' show roleLabel;
import '../kyc/kyc_screen.dart';
import '../notifications/notifications_screen.dart';
import '../orders/statements_screen.dart';
import 'addresses_screen.dart';
import 'profile_repository.dart';
import 'profile_screen.dart';
import 'settings_screen.dart';

/// Profile tab for buyers (design BA-19): who you are, your business and address at a glance, then the places you can go.
class ProfileHomeScreen extends ConsumerWidget {
  const ProfileHomeScreen({super.key, required this.role});
  final Role role;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final profile = ref.watch(profileProvider).valueOrNull;
    final me = ref.watch(meProvider).valueOrNull;
    final addresses = ref.watch(addressesProvider).valueOrNull ?? const <Json>[];
    final defaultAddress = addresses.isEmpty ? null : addresses.firstWhere((a) => a['isDefault'] == true, orElse: () => addresses.first);
    final kycStatus = ref.watch(kycCaseProvider).valueOrNull?['status'];
    final contact = [for (final v in [me?['phone'], me?['email']]) if (v is String && v.isNotEmpty) v].join(' · ');
    final name = (profile?['displayName'] as String?) ?? '';
    final avatarUrl = profile?['avatarUrl'] as String?;

    void open(Widget w) async {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => w));
      ref.invalidate(profileProvider);
      ref.invalidate(addressesProvider);
    }

    return ListView(padding: const EdgeInsets.all(16), children: [
      PCard(
        onTap: () => open(ProfileScreen(role: role)),
        child: Row(children: [
          CircleAvatar(
            radius: 30,
            backgroundColor: AppColors.tint,
            foregroundImage: avatarUrl == null ? null : NetworkImage(avatarUrl),
            child: Text(name.isEmpty ? '' : name.characters.first.toUpperCase(), style: displayStyle(24, color: AppColors.primaryDark)),
          ),
          const SizedBox(width: 14),
          Expanded(
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(name, style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700), maxLines: 1, overflow: TextOverflow.ellipsis),
              const SizedBox(height: 6),
              Align(alignment: Alignment.centerLeft, child: StatusChip(roleLabel(l, role), Tone.ok)),
              if (contact.isNotEmpty) ...[
                const SizedBox(height: 6),
                Text(contact, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
              ],
            ]),
          ),
          const Icon(Icons.edit_outlined, color: AppColors.muted),
        ]),
      ),
      if (role == Role.buyerBusiness) ...[
        const SizedBox(height: 14),
        Eyebrow(l.businessDetails),
        const SizedBox(height: 8),
        PCard(
          onTap: () => open(ProfileScreen(role: role)),
          child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
            Text((profile?['businessName'] as String?) ?? '', style: const TextStyle(fontWeight: FontWeight.w700)),
            if ((profile?['taxId'] as String?)?.isNotEmpty == true) ...[
              const SizedBox(height: 4),
              Text(l.taxOnFile, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
            ],
          ]),
        ),
      ],
      const SizedBox(height: 14),
      Eyebrow(l.addresses),
      const SizedBox(height: 8),
      PCard(
        onTap: () => open(const AddressesScreen()),
        child: defaultAddress == null
            ? Text(l.noAddressYet, style: const TextStyle(color: AppColors.muted))
            : Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Text('${defaultAddress['label']} · ${defaultAddress['city']}', style: const TextStyle(fontWeight: FontWeight.w700)),
                const SizedBox(height: 4),
                Text('${defaultAddress['line1']}', style: const TextStyle(fontSize: 14, color: AppColors.muted)),
              ]),
      ),
      const SizedBox(height: 14),
      // FR-KYC-09: optional verification for buyers; once approved providers see a Verified buyer mark.
      OutlinedButton(
        onPressed: () => open(const KycScreen()),
        child: Row(mainAxisAlignment: MainAxisAlignment.center, children: [
          Text(l.verification),
          if (kycStatus == 'APPROVED') ...[const SizedBox(width: 8), StatusChip(l.verifiedBuyer, Tone.ok)],
        ]),
      ),
      const SizedBox(height: 10),
      OutlinedButton(onPressed: () => open(const StatementsScreen()), child: Text(l.statements)),
      const SizedBox(height: 10),
      OutlinedButton(onPressed: () => open(NotificationsScreen(role: role)), child: Text(l.notifications)),
      const SizedBox(height: 10),
      OutlinedButton(onPressed: () => open(SettingsScreen(role: role)), child: Text(l.settings)),
      const SizedBox(height: 10),
      OutlinedButton(
        onPressed: () => ref.read(authProvider.notifier).signOut(),
        style: OutlinedButton.styleFrom(foregroundColor: AppColors.error, side: const BorderSide(color: AppColors.error, width: 2)),
        child: Text(l.signOut),
      ),
    ]);
  }
}
