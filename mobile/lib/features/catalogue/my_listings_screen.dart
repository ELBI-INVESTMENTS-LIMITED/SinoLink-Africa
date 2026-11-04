import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import 'catalogue_repository.dart';
import 'listing_form_screen.dart';

/// A supplier's own listings and where each one stands (FR-CAT-01, FR-CAT-05, design PA-17).
class MyListingsScreen extends ConsumerWidget {
  const MyListingsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final listings = ref.watch(myListingsProvider);

    Future<void> open([Map<String, dynamic>? listing]) async {
      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => ListingFormScreen(listing: listing)));
      ref.invalidate(myListingsProvider);
    }

    return Scaffold(
      appBar: AppBar(title: Text(l.myListings)),
      floatingActionButton: FloatingActionButton.extended(onPressed: () => open(), icon: const Icon(Icons.add), label: Text(l.listingNew)),
      body: listings.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(myListingsProvider), child: Text(l.retry))),
        data: (items) => items.isEmpty
            ? Center(child: Text(l.listingNone, style: const TextStyle(color: AppColors.muted)))
            : ListView(padding: const EdgeInsets.fromLTRB(16, 16, 16, 88), children: [
                for (final i in items)
                  Padding(
                    padding: const EdgeInsets.only(bottom: 12),
                    child: PCard(
                      onTap: () => open(i),
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Row(children: [
                          Expanded(child: Text(i['title'] as String, style: Theme.of(context).textTheme.titleMedium, maxLines: 2, overflow: TextOverflow.ellipsis)),
                          const SizedBox(width: 8),
                          StatusChip(listingStatusLabel(l, i['status'] as String), listingTone(i['status'] as String)),
                        ]),
                        if ((i['decisionReason'] as String?)?.isNotEmpty == true && (i['status'] == 'REJECTED' || i['status'] == 'HIDDEN'))
                          Padding(padding: const EdgeInsets.only(top: 6), child: Text(l.listingReason(i['decisionReason'] as String), style: const TextStyle(fontSize: 13, color: AppColors.muted))),
                      ]),
                    ),
                  ),
              ]),
      ),
    );
  }
}
