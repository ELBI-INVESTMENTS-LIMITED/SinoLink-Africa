import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../requests/provider_profile_screen.dart' show ReviewCard;
import '../requests/requests_repository.dart';
import 'profile_repository.dart';

/// A provider's own reputation (design PA-15): the rating buyers see, and what they wrote.
/// The rating appears once there are enough reviews to mean something.
class ReputationScreen extends ConsumerWidget {
  const ReputationScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final id = ref.watch(meProvider).valueOrNull?['id'] as String?;
    return Scaffold(
      appBar: AppBar(title: Text(l.menuReputation)),
      body: id == null
          ? const Center(child: CircularProgressIndicator())
          : ref.watch(providerReviewsProvider(id)).when(
                loading: () => const Center(child: CircularProgressIndicator()),
                error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(providerReviewsProvider(id)), child: Text(l.retry))),
                data: (r) {
                  final summary = r['summary'] as Map?;
                  final stars = summary?['stars'];
                  final count = ((summary?['count'] as num?) ?? 0).toInt();
                  final items = [for (final i in (r['items'] as List)) Map<String, dynamic>.from(i as Map)];
                  return ListView(padding: const EdgeInsets.all(16), children: [
                    PCard(
                      child: Column(children: [
                        Text(stars == null ? '—' : '$stars', style: displayStyle(56, height: 1)),
                        const SizedBox(height: 6),
                        Text(l.reviewsCountLine(count), style: const TextStyle(fontSize: 15, color: AppColors.muted)),
                      ]),
                    ),
                    const SizedBox(height: 12),
                    Text(l.repExplain, style: const TextStyle(fontSize: 14, height: 1.45, color: AppColors.text2)),
                    const SizedBox(height: 12),
                    if (items.isEmpty) PCard(child: Text(l.noReviewsYet, style: const TextStyle(color: AppColors.muted))),
                    for (final i in items) Padding(padding: const EdgeInsets.only(bottom: 10), child: ReviewCard(i)),
                  ]);
                },
              ),
    );
  }
}
