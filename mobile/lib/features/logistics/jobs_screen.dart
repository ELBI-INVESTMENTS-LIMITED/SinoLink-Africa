import 'package:dio/dio.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/api/api_client.dart' show isOffline;
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../orders/orders_screen.dart' show orderStatusLabel, orderTone;
import '../orders/shipment_section.dart';
import '../orders/tracking_dialog.dart';
import '../profile/profile_repository.dart';
import 'logistics_repository.dart';

/// The logistics partner's second tab: shipments the provider assigned to them (FR-LOG-04).
class JobsScreen extends ConsumerWidget {
  const JobsScreen({super.key});

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final l = AppLocalizations.of(context);
    final jobs = ref.watch(jobsProvider);
    final countries = ref.watch(countriesProvider).valueOrNull;
    return RefreshIndicator(
      onRefresh: () async => ref.refresh(jobsProvider.future).catchError((_) => <Json>[]),
      child: jobs.when(
        loading: () => const Center(child: CircularProgressIndicator()),
        error: (_, __) => ListView(children: [Center(child: TextButton(onPressed: () => ref.invalidate(jobsProvider), child: Text(l.retry)))]),
        data: (items) => items.isEmpty
            ? ListView(padding: const EdgeInsets.all(24), children: [const SizedBox(height: 40), Text(l.logiJobsEmpty, textAlign: TextAlign.center, style: const TextStyle(color: AppColors.muted))])
            : ListView.separated(
                padding: const EdgeInsets.all(16),
                physics: const AlwaysScrollableScrollPhysics(),
                itemCount: items.length,
                separatorBuilder: (_, __) => const SizedBox(height: 12),
                itemBuilder: (_, i) {
                  final j = items[i];
                  final shipment = j['shipment'] as Map?;
                  final status = j['orderStatus'] as String?;
                  return PCard(
                    onTap: () async {
                      await Navigator.of(context).push(MaterialPageRoute(builder: (_) => JobScreen(orderId: j['orderId'] as String)));
                      ref.invalidate(jobsProvider);
                    },
                    child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
                      const IconTile(Icons.local_shipping_outlined, bg: AppColors.orangeTint, fg: AppColors.orangeText),
                      const SizedBox(width: 12),
                      Expanded(
                        child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                          Text(laneLabel(countries, j['originCountry'] as String, j['destinationCountry'] as String), style: const TextStyle(fontSize: 17, fontWeight: FontWeight.w700)),
                          const SizedBox(height: 4),
                          Text(cargoSummary(l, j), style: const TextStyle(color: AppColors.muted)),
                        ]),
                      ),
                      const SizedBox(width: 8),
                      if (status != null) StatusChip(shipment != null ? shipmentStatusLabel(l, shipment['status'] as String) : orderStatusLabel(l, status), orderTone(status)),
                    ]),
                  );
                },
              ),
      ),
    );
  }
}

/// One assigned shipment: where the goods go, the shipment's timeline, and, once shipped, a way to post updates.
class JobScreen extends ConsumerStatefulWidget {
  const JobScreen({super.key, required this.orderId});
  final String orderId;

  @override
  ConsumerState<JobScreen> createState() => _JobScreenState();
}

class _JobScreenState extends ConsumerState<JobScreen> {
  bool _busy = false;

  Future<void> _track() async {
    final l = AppLocalizations.of(context);
    final draft = await askTracking(context);
    if (draft == null) return;
    setState(() => _busy = true);
    try {
      final dio = ref.read(dioProvider);
      final key = await uploadEvidencePhoto(dio, '/logistics/jobs/${widget.orderId}/evidence/upload-url', draft.photo);
      await dio.post('/logistics/jobs/${widget.orderId}/tracking', data: trackingBody(draft, key));
      ref.invalidate(jobProvider(widget.orderId));
      ref.invalidate(jobsProvider);
    } on DioException catch (e) {
      if (isOffline(e)) {
        // No signal (NFR-USA-02): keep the step on the phone; it is posted, with the time it happened, when back online.
        await keepTrackingOffline(ref.read(offlineQueueProvider), '/logistics/jobs/${widget.orderId}/tracking', draft);
        if (mounted) ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.trackingKeptOffline)));
      } else if (mounted) {
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(l.saveFailed)));
      }
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final detail = ref.watch(jobProvider(widget.orderId));
    final countries = ref.watch(countriesProvider).valueOrNull;
    return Scaffold(
      appBar: AppBar(title: Text(l.logiRequestTitle)),
      body: SafeArea(
        child: detail.when(
          loading: () => const Center(child: CircularProgressIndicator()),
          error: (_, __) => Center(child: TextButton(onPressed: () => ref.invalidate(jobProvider(widget.orderId)), child: Text(l.retry))),
          data: (j) {
            final status = j['orderStatus'] as String?;
            final addr = j['deliverTo'] as Map?;
            final shipment = j['shipment'] == null ? null : Map<String, dynamic>.from(j['shipment'] as Map);
            final mode = requestModeLabel(l, j);
            return RefreshIndicator(
              onRefresh: () async => ref.refresh(jobProvider(widget.orderId).future),
              child: ListView(padding: const EdgeInsets.all(16), physics: const AlwaysScrollableScrollPhysics(), children: [
                NavyCard(
                  child: Row(children: [
                    const IconTile(Icons.local_shipping_outlined, bg: AppColors.orange, fg: AppColors.navyDeep, size: 48),
                    const SizedBox(width: 14),
                    Expanded(
                      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                        Text(laneLabel(countries, j['originCountry'] as String, j['destinationCountry'] as String), style: const TextStyle(fontSize: 18, fontWeight: FontWeight.w700, color: Colors.white)),
                        const SizedBox(height: 4),
                        Text([if (mode != null) mode, cargoSummary(l, j)].where((s) => s.isNotEmpty).join(' · '), style: const TextStyle(color: AppColors.onNavyMuted)),
                      ]),
                    ),
                  ]),
                ),
                if (addr != null) ...[
                  const SizedBox(height: 12),
                  Eyebrow(l.logiDeliverTo),
                  const SizedBox(height: 8),
                  PCard(child: Text([addr['recipient'], addr['phone'], addr['line1'], addr['line2'], addr['city'], addr['region'], addr['postalCode'], addr['countryCode']].where((e) => e != null && '$e'.isNotEmpty).join('\n'))),
                ],
                const SizedBox(height: 12),
                if (status == 'PAID') Banner12(l.logiWaitingToShip, tone: Tone.warn),
                if (shipment != null) ...[const SizedBox(height: 12), ShipmentSection(shipment: shipment)],
                if (status == 'SHIPPED') ...[
                  const SizedBox(height: 16),
                  FilledButton(onPressed: _busy ? null : _track, child: _busy ? const SizedBox(height: 20, width: 20, child: CircularProgressIndicator(strokeWidth: 2)) : Text(l.addTrackingUpdate)),
                ],
              ]),
            );
          },
        ),
      ),
    );
  }
}
