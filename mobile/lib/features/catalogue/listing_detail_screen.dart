import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/money.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../requests/provider_profile_screen.dart';
import '../requests/request_wizard_screen.dart';
import '../requests/requests_repository.dart';
import 'catalogue_repository.dart';

/// One published listing: photographs, price tiers, specifications and the seller. "Start a request" opens the request
/// form with the listing's details filled in and linked to it (FR-CAT-04).
class ListingDetailScreen extends ConsumerWidget {
  const ListingDetailScreen({super.key, required this.listingId});
  final String listingId;

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final detail = ref.watch(listingDetailProvider(listingId));
    final currencies = ref.watch(currenciesProvider).valueOrNull;

    return Scaffold(
      appBar: AppBar(title: Text(l.catalogueTitle)),
      body: detail.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(listingDetailProvider(listingId)), child: Text(l.catalogueLoadFailed))),
        data: (d) {
          final cur = d['currency'] as String;
          final images = [for (final i in (d['images'] as List? ?? const [])) (i as Map)['url'] as String];
          final tiers = [for (final t in (d['priceTiers'] as List? ?? const [])) Map<String, dynamic>.from(t as Map)];
          final specs = [for (final s in (d['specifications'] as List? ?? const [])) Map<String, dynamic>.from(s as Map)];
          return ListView(padding: const EdgeInsets.all(16), children: [
            if (images.isNotEmpty)
              SizedBox(
                height: 220,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  itemCount: images.length,
                  separatorBuilder: (_, __) => const SizedBox(width: 10),
                  itemBuilder: (_, i) => ClipRRect(borderRadius: BorderRadius.circular(12), child: Image.network(images[i], height: 220, fit: BoxFit.cover)),
                ),
              ),
            const SizedBox(height: 14),
            Text(d['title'] as String, style: displayStyle(24)),
            const SizedBox(height: 6),
            Text('${l.catalogueMoq('${d['minOrderQty']}')} · ${availabilityLabel(l, d['availability'] as String?)}', style: const TextStyle(color: AppColors.muted)),
            const SizedBox(height: 12),
            Text(d['description'] as String),
            if (tiers.isNotEmpty) ...[
              const SizedBox(height: 16),
              Eyebrow(l.catalogueTiers),
              const SizedBox(height: 8),
              PCard(
                child: Column(children: [
                  for (final t in tiers)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                        Text(l.catalogueTierRow('${t['minQty']}', formatMinor('${t['unitPriceMinor']}', cur, exponentFor(currencies, cur)))),
                      ]),
                    ),
                ]),
              ),
            ],
            if (specs.isNotEmpty) ...[
              const SizedBox(height: 16),
              Eyebrow(l.catalogueSpecs),
              const SizedBox(height: 8),
              PCard(
                child: Column(children: [
                  for (final s in specs)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 4),
                      child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                        Text('${s['name']}', style: const TextStyle(color: AppColors.muted)),
                        const SizedBox(width: 16),
                        Flexible(child: Text('${s['value']}', textAlign: TextAlign.end, style: const TextStyle(fontWeight: FontWeight.w600))),
                      ]),
                    ),
                ]),
              ),
            ],
            const SizedBox(height: 16),
            if ((d['supplierName'] as String?)?.isNotEmpty == true)
              PCard(
                onTap: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => ProviderProfileScreen(providerId: d['supplierId'] as String))),
                child: Row(children: [
                  Expanded(child: Text(l.catalogueSoldBy(d['supplierName'] as String), style: const TextStyle(fontWeight: FontWeight.w700))),
                  const Icon(Icons.chevron_right, color: AppColors.muted),
                ]),
              ),
            const SizedBox(height: 16),
            FilledButton(
              onPressed: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => RequestWizardScreen(listing: d))),
              child: Text(l.catalogueStartRequest),
            ),
          ]);
        },
      ),
    );
  }
}
