import 'package:dio/dio.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../orders/shipment_section.dart';
import '../profile/profile_repository.dart';

List<Json> _items(dynamic data) => [for (final e in (data['items'] as List)) Map<String, dynamic>.from(e as Map)];

/// Open shipment requests on the partner's lanes (FR-LOG-04).
final shipmentRequestsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/logistics/requests');
  return _items(r.data);
});

final shipmentRequestProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/logistics/requests/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

/// Shipments assigned to this partner.
/// Freight payouts for the signed-in logistics partner.
final partnerEarningsProvider = FutureProvider.autoDispose<Json>((ref) async {
  final r = await ref.watch(dioProvider).get('/logistics/earnings');
  return Map<String, dynamic>.from(r.data as Map);
});

final jobsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/logistics/jobs');
  return _items(r.data);
});

final jobProvider = FutureProvider.autoDispose.family<Json, String>((ref, orderId) async {
  final r = await ref.watch(dioProvider).get('/logistics/jobs/$orderId');
  return Map<String, dynamic>.from(r.data as Map);
});

/// The provider's own shipment request for an order, with the quotes received, or null when none was made.
final orderShipmentRequestProvider = FutureProvider.autoDispose.family<Json?, String>((ref, orderId) async {
  final r = await ref.watch(dioProvider).get('/orders/$orderId/shipment-request');
  final req = r.data['request'];
  return req == null ? null : Map<String, dynamic>.from(req as Map);
});

/// True when the server refused because the partner is not verified yet.
bool isKycRequired(Object e) => e is DioException && (e.response?.data is Map) && ((e.response!.data as Map)['error'] as Map?)?['code'] == 'KYC_REQUIRED';

String countryName(List<Json>? countries, String code) {
  for (final c in countries ?? const <Json>[]) {
    if (c['code'] == code) return c['name'] as String;
  }
  return code;
}

/// "China → Kenya"
String laneLabel(List<Json>? countries, String origin, String destination) => '${countryName(countries, origin)} → ${countryName(countries, destination)}';

/// "3 packages · 12.5 kg · 0.08 m³", whichever were given.
String cargoSummary(AppLocalizations l, Json r) {
  String trim(Object v) {
    final n = num.tryParse('$v');
    return n == null ? '$v' : (n == n.roundToDouble() ? n.toStringAsFixed(0) : '$n');
  }

  return [
    if (r['packages'] != null) '${r['packages']} ${l.shipmentPackages.toLowerCase()}',
    if (r['weightKg'] != null) '${trim(r['weightKg']!)} kg',
    if (r['volumeCbm'] != null) '${trim(r['volumeCbm']!)} m³',
  ].join(' · ');
}

String? requestModeLabel(AppLocalizations l, Json r) => r['mode'] == null ? null : shipmentModeLabel(l, r['mode'] as String);

/// 4500000 with two decimals -> "45000.00", for filling a price field.
String minorToMajor(String minor, int exponent) {
  if (exponent == 0) return minor;
  final padded = minor.padLeft(exponent + 1, '0');
  return '${padded.substring(0, padded.length - exponent)}.${padded.substring(padded.length - exponent)}';
}
