import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../auth/register_screen.dart' show roleLabel;
import '../profile/profile_repository.dart' show Json;
import 'requests_repository.dart';

/// A provider's public page (design BA-15): verified status, rating, completed orders and what buyers said.
/// It shows no private contact details; those never leave the platform.
class ProviderProfileScreen extends ConsumerWidget {
  const ProviderProfileScreen({super.key, required this.providerId});
  final String providerId;

  /// FR-REQ-06: a buyer picks one of their open requests and asks this provider to quote on it.
  Future<void> _invite(BuildContext context, WidgetRef ref) async {
    final l = AppLocalizations.of(context);
    final messenger = ScaffoldMessenger.of(context);
    final all = await ref.read(myRequestsProvider.future);
    final open = [for (final r in all) if (r['status'] == 'OPEN') r];
    if (open.isEmpty) {
      messenger.showSnackBar(SnackBar(content: Text(l.inviteNoOpen)));
      return;
    }
    if (!context.mounted) return;
    final picked = await showModalBottomSheet<Json>(
      context: context,
      builder: (sheet) => SafeArea(
        child: Column(mainAxisSize: MainAxisSize.min, children: [
          Padding(padding: const EdgeInsets.all(16), child: Text(l.inviteChoose, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 16))),
          for (final r in open) ListTile(title: Text(r['title'] as String, maxLines: 2, overflow: TextOverflow.ellipsis), onTap: () => Navigator.pop(sheet, r)),
        ]),
      ),
    );
    if (picked == null) return;
    try {
      final res = await ref.read(dioProvider).post('/requests/${picked['id']}/invite', data: {'providerId': providerId}, options: idempotent());
      messenger.showSnackBar(SnackBar(content: Text(res.data['alreadyAsked'] == true ? l.inviteAlready : l.inviteSent)));
    } catch (_) {
      messenger.showSnackBar(SnackBar(content: Text(l.inviteFailed)));
    }
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final profile = ref.watch(providerProfileProvider(providerId));
    final reviews = ref.watch(providerReviewsProvider(providerId));
    final viewer = ref.watch(authProvider).role;
    return Scaffold(
      appBar: AppBar(title: Text(l.providerTitle)),
      body: profile.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: Padding(padding: const EdgeInsets.all(24), child: Text(l.providerLoadFailed, style: const TextStyle(color: AppColors.muted)))),
        data: (p) {
          final role = Role.parse(p['role'] as String?);
          final rating = p['rating'] as Map?;
          final stars = rating?['stars'];
          final place = [for (final v in [p['city'], p['countryCode']]) if (v is String && v.isNotEmpty) v].join(', ');
          final languages = ((p['languages'] as List?) ?? const []).join(', ');
          final avatarUrl = p['avatarUrl'] as String?;
          final name = (p['businessName'] as String?)?.isNotEmpty == true ? p['businessName'] as String : (p['displayName'] as String? ?? '');
          return ListView(padding: const EdgeInsets.all(16), children: [
            PCard(
              child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Row(children: [
                  CircleAvatar(
                    radius: 26,
                    backgroundColor: AppColors.tint,
                    foregroundImage: avatarUrl == null ? null : NetworkImage(avatarUrl),
                    child: Text(name.isEmpty ? '' : name.characters.first.toUpperCase(), style: displayStyle(20, color: AppColors.primaryDark)),
                  ),
                  const SizedBox(width: 12),
                  Expanded(child: Text(name, style: const TextStyle(fontWeight: FontWeight.w700, fontSize: 18))),
                ]),
                const SizedBox(height: 10),
                Wrap(spacing: 8, runSpacing: 8, children: [
                  StatusChip(role == null ? l.verifiedChip : '${l.verifiedChip} · ${roleLabel(l, role)}', Tone.ok),
                ]),
                const SizedBox(height: 10),
                Text(
                  [
                    stars != null ? l.ratingStars('$stars') : l.noRatingYet,
                    l.providerCompletedOrders(((p['completedOrders'] as num?) ?? 0).toInt()),
                  ].join(' · '),
                  style: const TextStyle(fontSize: 14, color: AppColors.muted),
                ),
                if (place.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(place, style: const TextStyle(fontSize: 14, color: AppColors.muted))),
                if (languages.isNotEmpty) Padding(padding: const EdgeInsets.only(top: 4), child: Text(languages, style: const TextStyle(fontSize: 14, color: AppColors.muted))),
                if (((p['categories'] as List?) ?? const []).isNotEmpty)
                  Padding(
                    padding: const EdgeInsets.only(top: 10),
                    child: Wrap(spacing: 6, runSpacing: 6, children: [
                      for (final c in (p['categories'] as List).cast<Map>())
                        Chip(
                          visualDensity: VisualDensity.compact,
                          label: Text(((Localizations.localeOf(context).languageCode == 'zh' ? c['nameZh'] : c['nameEn']) ?? c['nameEn']).toString(), style: const TextStyle(fontSize: 12)),
                        ),
                    ]),
                  ),
                if ((p['bio'] as String?)?.trim().isNotEmpty == true) ...[const SizedBox(height: 12), Text(p['bio'] as String)],
              ]),
            ),
            if (viewer?.isBuyer == true && (role == Role.agent || role == Role.supplier)) ...[
              const SizedBox(height: 12),
              FilledButton.icon(onPressed: () => _invite(context, ref), icon: const Icon(Icons.person_add_alt_1), label: Text(l.inviteToRequest)),
            ],
            const SizedBox(height: 16),
            Eyebrow(l.recentReviews),
            const SizedBox(height: 8),
            reviews.when(
              loading: () => const Padding(padding: EdgeInsets.all(16), child: Center(child: CircularProgressIndicator())),
              error: (_, __) => const SizedBox.shrink(),
              data: (r) {
                final items = [for (final i in (r['items'] as List)) Map<String, dynamic>.from(i as Map)];
                if (items.isEmpty) return PCard(child: Text(l.noReviewsYet, style: const TextStyle(color: AppColors.muted)));
                return Column(children: [for (final i in items) Padding(padding: const EdgeInsets.only(bottom: 10), child: ReviewCard(i))]);
              },
            ),
          ]);
        },
      ),
    );
  }
}

class ReviewCard extends StatelessWidget {
  const ReviewCard(this.review, {super.key});
  final Json review;

  @override
  Widget build(BuildContext context) {
    final rating = (review['rating'] as num).toInt();
    final comment = (review['comment'] as String?)?.trim();
    return PCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        Row(children: [
          Text('★' * rating + '☆' * (5 - rating), style: const TextStyle(color: AppColors.amberDot, fontSize: 16)),
          const SizedBox(width: 8),
          Expanded(child: Text([if (review['reviewer'] != null) review['reviewer'] as String, (review['createdAt'] as String).substring(0, 10)].join(' · '), style: const TextStyle(fontSize: 13, color: AppColors.muted))),
        ]),
        if (comment != null && comment.isNotEmpty) ...[const SizedBox(height: 6), Text(comment)],
        if ((review['reply'] as String?)?.isNotEmpty == true)
          Container(
            margin: const EdgeInsets.only(top: 8),
            padding: const EdgeInsets.all(10),
            decoration: BoxDecoration(color: AppColors.infoTint, borderRadius: BorderRadius.circular(10)),
            child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
              Text(AppLocalizations.of(context).reviewTheirReply, style: const TextStyle(fontSize: 12, fontWeight: FontWeight.w700, color: AppColors.info)),
              const SizedBox(height: 2),
              Text(review['reply'] as String),
            ]),
          ),
      ]),
    );
  }
}
