import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/register_screen.dart' show roleLabel;
import '../profile/profile_repository.dart' show Json;
import 'requests_repository.dart';

/// A provider's public page (design BA-15): verified status, rating, completed orders and what buyers said.
/// It shows no private contact details; those never leave the platform.
class ProviderProfileScreen extends ConsumerWidget {
  const ProviderProfileScreen({super.key, required this.providerId});
  final String providerId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final profile = ref.watch(providerProfileProvider(providerId));
    final reviews = ref.watch(providerReviewsProvider(providerId));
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
                if ((p['bio'] as String?)?.trim().isNotEmpty == true) ...[const SizedBox(height: 12), Text(p['bio'] as String)],
              ]),
            ),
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
      ]),
    );
  }
}
