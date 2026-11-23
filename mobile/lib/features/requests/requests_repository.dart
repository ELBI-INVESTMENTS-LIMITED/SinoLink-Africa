import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';

final currenciesProvider = FutureProvider<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/currencies');
  return [for (final c in r.data as List) Map<String, dynamic>.from(c as Map)];
});

/// Minor-unit exponent for a currency code; two decimals unless the master data says otherwise.
int exponentFor(List<Json>? currencies, String code) {
  for (final c in currencies ?? const <Json>[]) {
    if (c['code'] == code) return (c['minorUnit'] as num).toInt();
  }
  return 2;
}

/// True after a request was submitted, until the buyer dismisses the confirmation on My requests. Resets on sign-in and sign-out.
final requestSubmittedBannerProvider = StateProvider<bool>((ref) {
  ref.watch(authProvider.select((a) => a.epoch));
  return false;
});

final myRequestsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/requests', queryParameters: {'limit': 50});
  return [for (final i in r.data['items'] as List) Map<String, dynamic>.from(i as Map)];
});

final requestDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/requests/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

final requestQuotationsProvider = FutureProvider.autoDispose.family<List<Json>, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/requests/$id/quotations');
  return [for (final q in r.data as List) Map<String, dynamic>.from(q as Map)];
});

/// A provider's public page: what any buyer may see.
final providerProfileProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/providers/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

/// Reviews buyers left for a provider, newest first, with the rating summary.
final providerReviewsProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/providers/$id/reviews', queryParameters: {'limit': 10});
  return Map<String, dynamic>.from(r.data as Map);
});

/// What the provider narrowed the inbox to (FR-REQ-09). Empty means everything routed to them.
class InboxFilters {
  const InboxFilters({this.categoryId, this.destination, this.minQuantity, this.maxAgeDays});
  final String? categoryId;
  final String? destination;
  final int? minQuantity;
  final int? maxAgeDays;
  bool get isEmpty => categoryId == null && destination == null && minQuantity == null && maxAgeDays == null;
  int get count => [categoryId, destination, minQuantity, maxAgeDays].where((e) => e != null).length;
  Map<String, dynamic> toQuery() => {
        if (categoryId != null) 'categoryId': categoryId,
        if (destination != null) 'destination': destination,
        if (minQuantity != null) 'minQuantity': minQuantity,
        if (maxAgeDays != null) 'maxAgeDays': maxAgeDays,
      };
}

final inboxFiltersProvider = StateProvider<InboxFilters>((ref) => const InboxFilters());

final inboxProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final filters = ref.watch(inboxFiltersProvider);
  final r = await ref.watch(dioProvider).get('/inbox', queryParameters: {'limit': 50, ...filters.toQuery()});
  return [for (final i in r.data['items'] as List) Map<String, dynamic>.from(i as Map)];
});

final inboxItemProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/inbox/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

final myQuotationsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/quotations/mine');
  return [for (final q in r.data as List) Map<String, dynamic>.from(q as Map)];
});

final threadsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/threads');
  return [for (final t in r.data as List) Map<String, dynamic>.from(t as Map)];
});
