import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../auth/auth_controller.dart';

typedef Json = Map<String, dynamic>;

/// The signed-in user's profile, or null until onboarding is finished.
/// Everything below belongs to one signed-in user, so each provider restarts when the session changes.
final profileProvider = FutureProvider<Json?>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/profile');
  return r.data is Map ? Map<String, dynamic>.from(r.data as Map) : null;
});

/// Sign-in details of the account: contact, role.
final meProvider = FutureProvider<Json>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/auth/me');
  return Map<String, dynamic>.from(r.data as Map);
});

/// Devices this account is signed in on.
final sessionsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/auth/sessions');
  return [for (final x in r.data as List) Map<String, dynamic>.from(x as Map)];
});

/// Product categories a request can be filed under.
final categoriesProvider = FutureProvider<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/categories');
  return [for (final c in r.data as List) Map<String, dynamic>.from(c as Map)];
});

final countriesProvider = FutureProvider<List<Json>>((ref) async {
  final r = await ref.watch(dioProvider).get('/countries');
  return [for (final c in r.data as List) Map<String, dynamic>.from(c as Map)];
});

/// The cities offered for one country (ISO code); empty when the country has no list, and the form then asks for text.
final citiesProvider = FutureProvider.family<List<String>, String>((ref, code) async {
  final r = await ref.watch(dioProvider).get('/cities', queryParameters: {'country': code});
  return [for (final c in r.data as List) (c as Map)['name'] as String];
});

final addressesProvider = FutureProvider<List<Json>>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/addresses');
  return [for (final a in r.data as List) Map<String, dynamic>.from(a as Map)];
});

final kycCaseProvider = FutureProvider<Json>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/kyc/case');
  return Map<String, dynamic>.from(r.data as Map);
});

final kycChecklistProvider = FutureProvider<List<Json>>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/kyc/checklist');
  return [for (final i in r.data as List) Map<String, dynamic>.from(i as Map)];
});
