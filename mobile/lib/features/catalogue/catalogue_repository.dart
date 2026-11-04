import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../../core/theme/widgets.dart' show Tone;
import '../../l10n/app_localizations.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart' show Json;

/// The catalogue is optional (FR-CAT); the server says whether it is switched on, and the app shows no entry point otherwise.
final catalogueEnabledProvider = FutureProvider<bool>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  try {
    final r = await ref.watch(dioProvider).get('/catalogue/status');
    return r.data['enabled'] == true;
  } catch (_) {
    return false;
  }
});

final listingDetailProvider = FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/catalogue/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

final myListingsProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  ref.watch(authProvider.select((a) => a.epoch));
  final r = await ref.watch(dioProvider).get('/listings/mine');
  return [for (final l in r.data as List) Map<String, dynamic>.from(l as Map)];
});

/// How available the product is, in words.
String availabilityLabel(AppLocalizations l, String? a) => switch (a) {
      'IN_STOCK' => l.availabilityInStock,
      'MADE_TO_ORDER' => l.availabilityMadeToOrder,
      'LIMITED' => l.availabilityLimited,
      _ => a ?? '',
    };

/// A listing's place in its lifecycle (FR-CAT-05), in words.
String listingStatusLabel(AppLocalizations l, String s) => switch (s) {
      'PENDING_REVIEW' => l.listingStatusPending,
      'PUBLISHED' => l.listingStatusPublished,
      'HIDDEN' => l.listingStatusHidden,
      'REJECTED' => l.listingStatusRejected,
      _ => l.listingStatusDraft,
    };

/// Suppliers change content only while a listing is a draft or hidden (FR-CAT-05).
bool listingEditable(String status) => status == 'DRAFT' || status == 'HIDDEN';

/// Colour for a listing's status chip.
Tone listingTone(String status) => switch (status) {
      'PUBLISHED' => Tone.ok,
      'PENDING_REVIEW' => Tone.info,
      'REJECTED' => Tone.bad,
      'HIDDEN' => Tone.warn,
      _ => Tone.mute,
    };
