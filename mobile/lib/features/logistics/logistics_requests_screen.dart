import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/auth/role.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart';
import '../profile/profile_screen.dart';
import 'logistics_repository.dart';
import 'logistics_request_screen.dart';

/// The logistics partner's first tab: open shipment requests on the lanes they serve (PA-12).
class LogisticsRequestsScreen extends ConsumerWidget {
  const LogisticsRequestsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final requests = ref.watch(shipmentRequestsProvider);
    final countries = ref.watch(countriesProvider).valueOrNull;
    final lanes = ((ref.watch(profileProvider).valueOrNull?['serviceLanes'] as List?) ?? const []);

    Widget message(String text, {String? action, VoidCallback? onAction}) => ListView(padding: const EdgeInsets.all(24), children: [
          const SizedBox(height: 40),
          Text(text, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted)),
          if (action != null) Padding(padding: const EdgeInsets.only(top: 12), child: Center(child: FilledButton(onPressed: onAction, child: Text(action)))),
        ]);

    return RefreshIndicator(
      onRefresh: () async {
        ref.invalidate(profileProvider);
        await ref.refresh(shipmentRequestsProvider.future).catchError((_) => <Json>[]);
      },
      child: requests.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (e, _) => isKycRequired(e)
            ? message(l.logiKycNeeded)
            : message(l.saveFailed, action: l.retry, onAction: () => ref.invalidate(shipmentRequestsProvider)),
        data: (items) {
          if (lanes.isEmpty) {
            return message(l.logiNoLanes, action: l.logiAddLanesAction, onAction: () => Navigator.of(context).push(MaterialPageRoute(builder: (_) => const ProfileScreen(role: Role.logistics))));
          }
          if (items.isEmpty) return message(l.logiRequestsEmpty);
          return ListView.separated(
            padding: const EdgeInsets.all(16),
            physics: const AlwaysScrollableScrollPhysics(),
            itemCount: items.length,
            separatorBuilder: (_, __) => const SizedBox(height: 12),
            itemBuilder: (_, i) {
              final r = items[i];
              final mine = r['myQuote'] as Map?;
              final mode = requestModeLabel(l, r);
              return PCard(
                onTap: () async {
                  await Navigator.of(context).push(MaterialPageRoute(builder: (_) => LogisticsRequestScreen(id: r['id'] as String)));
                  ref.invalidate(shipmentRequestsProvider);
                },
                child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                    Expanded(child: Text(laneLabel(countries, r['originCountry'] as String, r['destinationCountry'] as String), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700))),
                    if (mine != null) ...[const SizedBox(width: 8), StatusChip(l.logiQuoteSent, Tone.info)],
                  ]),
                  const SizedBox(height: 6),
                  Text([if (mode != null) mode, cargoSummary(l, r)].where((s) => s.isNotEmpty).join(' · '), style: const TextStyle(color: AppColors.muted)),
                ]),
              );
            },
          );
        },
      ),
    );
  }
}
