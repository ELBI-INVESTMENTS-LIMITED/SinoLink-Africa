import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../auth/auth_controller.dart';
import '../profile/profile_repository.dart';
import '../../core/api/cursor_pages.dart';

final ordersProvider = FutureProvider.autoDispose<List<Json>>((ref) async {
  return fetchCursorPages(ref.watch(dioProvider), '/orders',
      decode: (items) =>
          [for (final o in items as List) Map<String, dynamic>.from(o as Map)]);
});

final orderDetailProvider =
    FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/orders/$id');
  return Map<String, dynamic>.from(r.data as Map);
});

final orderReviewProvider =
    FutureProvider.autoDispose.family<Json, String>((ref, id) async {
  final r = await ref.watch(dioProvider).get('/orders/$id/review');
  return Map<String, dynamic>.from(r.data as Map);
});
