import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import '../../core/theme/app_theme.dart';
import '../../core/theme/widgets.dart';
import '../../l10n/app_localizations.dart';
import '../profile/profile_repository.dart' show Json;

/// The statuses a parcel moves through, in order (FR-LOG-02). The server owns the list; these are its words.
const shipmentStatuses = ['SHIPPED', 'IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY', 'DELIVERED'];

/// What a person may post by hand; shipping and delivery are recorded by their own actions.
const trackingStatuses = ['IN_TRANSIT', 'CUSTOMS', 'OUT_FOR_DELIVERY'];

String shipmentStatusLabel(AppLocalizations l, String status) => switch (status) {
      'SHIPPED' => l.shipmentStatusShipped,
      'IN_TRANSIT' => l.shipmentStatusInTransit,
      'CUSTOMS' => l.shipmentStatusCustoms,
      'OUT_FOR_DELIVERY' => l.shipmentStatusOutForDelivery,
      'DELIVERED' => l.shipmentStatusDelivered,
      _ => status,
    };

String shipmentModeLabel(AppLocalizations l, String mode) => switch (mode) {
      'AIR' => l.shipmentModeAir,
      'SEA' => l.shipmentModeSea,
      'ROAD' => l.shipmentModeRoad,
      _ => mode,
    };

/// "12.50" -> "12.5": the API sends decimals as strings with trailing zeros.
String _trim(Object? v) {
  final n = num.tryParse('$v');
  return n == null ? '$v' : (n == n.roundToDouble() ? n.toStringAsFixed(0) : '$n');
}

/// The shipment on an order (FR-LOG-03): carrier, reference and what is being sent, then every step so far, newest last.
class ShipmentSection extends StatelessWidget {
  const ShipmentSection({super.key, required this.shipment});
  final Json shipment;

  @override
  Widget build(BuildContext context) {
    final l = AppLocalizations.of(context);
    final locale = Localizations.localeOf(context).toString();
    final day = DateFormat('d MMM yyyy', locale);
    final stamp = DateFormat('d MMM, HH:mm', locale);
    final events = [for (final e in shipment['events'] as List) Map<String, dynamic>.from(e as Map)];
    final status = shipment['status'] as String;

    String? date(String key) => shipment[key] == null ? null : day.format(DateTime.parse(shipment[key] as String).toLocal());
    final facts = <(String, String)>[
      if (shipment['carrier'] != null) (l.shipmentCarrier, shipment['carrier'] as String),
      if (shipment['mode'] != null) (l.shipmentTransport, shipmentModeLabel(l, shipment['mode'] as String)),
      if (shipment['trackingRef'] != null) (l.trackingReference, shipment['trackingRef'] as String),
      if (shipment['packages'] != null) (l.shipmentPackages, '${shipment['packages']}'),
      if (shipment['weightKg'] != null) (l.shipmentWeight, _trim(shipment['weightKg'])),
      if (shipment['volumeCbm'] != null) (l.shipmentVolume, _trim(shipment['volumeCbm'])),
      if (date('etd') != null) (l.shipmentDeparture, date('etd')!),
      if (date('eta') != null) (l.shipmentArrival, date('eta')!),
    ];

    return PCard(
      child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
        SizedBox(
          width: double.infinity,
          // A wrap, not a row: the longest status ("Customs / processing") drops under the title on a narrow screen.
          child: Wrap(alignment: WrapAlignment.spaceBetween, crossAxisAlignment: WrapCrossAlignment.center, runSpacing: 6, children: [
            Text(l.shipmentTitle, style: Theme.of(context).textTheme.titleSmall),
            StatusChip(shipmentStatusLabel(l, status), status == 'DELIVERED' ? Tone.ok : Tone.info),
          ]),
        ),
        for (final (label, value) in facts)
          Padding(
            padding: const EdgeInsets.only(top: 8),
            child: Row(crossAxisAlignment: CrossAxisAlignment.start, mainAxisAlignment: MainAxisAlignment.spaceBetween, children: [
              Text(label, style: const TextStyle(fontSize: 14, color: AppColors.muted)),
              const SizedBox(width: 12),
              Flexible(child: Text(value, textAlign: TextAlign.end, style: monoStyle(size: 14))),
            ]),
          ),
        if (events.isNotEmpty) ...[
          const Divider(height: 28),
          for (var i = 0; i < events.length; i++)
            Padding(
              padding: const EdgeInsets.only(bottom: 12),
              child: Row(crossAxisAlignment: CrossAxisAlignment.start, children: [
                Column(children: [
                  Container(width: 12, height: 12, margin: const EdgeInsets.only(top: 3), decoration: BoxDecoration(shape: BoxShape.circle, color: i == events.length - 1 ? AppColors.primary : AppColors.field)),
                ]),
                const SizedBox(width: 12),
                Expanded(
                  child: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                    Text(shipmentStatusLabel(l, events[i]['status'] as String), style: const TextStyle(fontWeight: FontWeight.w700)),
                    Text(
                      [if (events[i]['locationText'] != null) events[i]['locationText'] as String, stamp.format(DateTime.parse(events[i]['createdAt'] as String).toLocal())].join(' · '),
                      style: const TextStyle(fontSize: 13, color: AppColors.muted),
                    ),
                    if ((events[i]['note'] as String?)?.isNotEmpty == true) Padding(padding: const EdgeInsets.only(top: 2), child: Text(events[i]['note'] as String)),
                    if (events[i]['photoUrl'] != null)
                      Padding(
                        padding: const EdgeInsets.only(top: 6),
                        child: ClipRRect(borderRadius: BorderRadius.circular(8), child: Image.network(events[i]['photoUrl'] as String, width: 96, height: 96, fit: BoxFit.cover, errorBuilder: (_, __, ___) => const SizedBox(width: 96, height: 96, child: Icon(Icons.broken_image_outlined)))),
                      ),
                  ]),
                ),
              ]),
            ),
        ],
      ]),
    );
  }
}
